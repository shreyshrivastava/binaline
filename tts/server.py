# Bina Line voice service, CPU only.
#   POST /tts {"text", "lang"} -> audio/wav       Seva's voice: Kokoro-82M (Apache 2.0) via ONNX
#   POST /stt {"audio", "lang"} -> {"text"}        Speech-to-text: Wispr Flow if WISPR_API_KEY is set, else Hindi Whisper on this machine
#   GET  /health, GET /stt/health
import base64, io, json, os, time, urllib.error, urllib.request
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import soundfile as sf
import numpy as np
from kokoro_onnx import Kokoro

VOICES = {'hi': 'hf_beta', 'hinglish': 'hf_beta', 'en': 'hf_alpha'}  # picked by ear: Hindi voice 2 for Hindi; voice 1 for English (Indian accent)
LANGS = {'hi': 'hi', 'hinglish': 'hi', 'en': 'en-us'}
MAX_CHARS = 400  # one sentence; refuse anything bigger

# Wispr Flow (https://api-docs.wisprflow.ai). The key stays on this server; the browser never sees it.
WISPR_KEY = os.environ.get('WISPR_API_KEY', '').strip()
WISPR_URL = os.environ.get('WISPR_URL', 'https://platform-api.wisprflow.ai/api/v1/dash/api')
STT_LANGS = {'hi': ['hi'], 'en': ['en'], 'hinglish': ['hi', 'en'], 'name': ['hi']}
MAX_AUDIO = 3_000_000  # base64 bytes, ~60 s of 16 kHz mono; one answer is a few seconds
# Uncommon words for the recogniser: common Indian names and the words patients use here
DICTIONARY = ['Srivastava', 'Shrey', 'Sharma', 'Verma', 'Gupta', 'Yadav', 'Tiwari', 'Mishra', 'Pandey', 'Chaudhary', 'Singh', 'Kumar',
              'Jaiswal', 'Agarwal', 'Tripathi', 'Dwivedi', 'Upadhyay', 'Irfan', 'Mohammad', 'Sunita', 'Lakshmi', 'Rajesh', 'Suresh',
              'Bina Line', 'Seva', 'OPD', 'bukhaar', 'khaansi', 'zukaam', 'kamzori', 'mahwari', 'Ayushman']

# Local speech-to-text: vasista22/whisper-hindi-small (Apache 2.0), int8. 9% word errors on Google FLEURS Hindi,
# ~0.8 s per 5 s answer on 4 CPU threads. English answers use Whisper base.en (MIT): 20% word errors on FLEURS English, ~0.2 s.
MODELS = os.environ.get('MODELS_DIR', '/models')
WHISPER_DIR = f'{MODELS}/whisper-hindi-small'
WHISPER_EN_DIR = f'{MODELS}/whisper-base.en'
whisper = whisper_en = None
if os.path.isdir(WHISPER_DIR) and os.path.isdir(WHISPER_EN_DIR):
    from faster_whisper import WhisperModel
    load = lambda d: WhisperModel(d, device='cpu', compute_type='int8', cpu_threads=int(os.environ.get('WHISPER_THREADS', 4)))
    whisper, whisper_en = load(WHISPER_DIR), load(WHISPER_EN_DIR)

# Words patients say at an OPD, so Whisper leans toward them when the audio is unclear ("पीठ" not "पीट")
HINT = {'hi': 'मरीज़ अपनी तकलीफ़ बता रहा है: बुखार, खांसी, ज़ुकाम, पेट दर्द, पीठ दर्द, कमर दर्द, सिर दर्द, घुटने में दर्द, उल्टी, दस्त, कमज़ोरी, चक्कर, '
              'सांस, सीने में दर्द, दांत, कान, गला, आंख, खुजली, माहवारी। मेरा नाम सुनीता है, उम्र पैंतालीस साल, दो दिन से।',
        'en': 'A patient at a hospital OPD in India describes the problem: fever, cough, back pain, stomach ache, headache, two days, my name is Suresh.'}

def local_stt(audio_b64, lang):
    wav, _ = sf.read(io.BytesIO(base64.b64decode(audio_b64)), dtype='float32')  # kiosk sends 16 kHz mono WAV
    m, code = (whisper_en, 'en') if lang == 'en' else (whisper, 'hi')
    segs, _ = m.transcribe(np.asarray(wav), language=code, beam_size=1, vad_filter=True, initial_prompt=HINT[code])
    return ' '.join(s.text.strip() for s in segs)

kokoro = Kokoro(f'{MODELS}/kokoro-v1.0.int8.onnx', f'{MODELS}/voices-v1.0.bin')

@lru_cache(maxsize=512)  # Bina Line repeats the same prompts; cached ones return instantly
def synth(text, lang):
    audio, sr = kokoro.create(text, voice=VOICES[lang], speed=0.95, lang=LANGS[lang])
    buf = io.BytesIO(); sf.write(buf, audio, sr, format='WAV'); return buf.getvalue()

def wispr(audio_b64, lang):
    body = json.dumps({'audio': audio_b64, 'language': STT_LANGS[lang],
                       'context': {'app': {'name': 'Bina Line', 'type': 'other'}, 'dictionary_context': DICTIONARY}}).encode()
    req = urllib.request.Request(WISPR_URL, data=body, method='POST',
                                 headers={'Authorization': f'Bearer {WISPR_KEY}', 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read()).get('text', '')

class H(BaseHTTPRequestHandler):
    def _send(self, code, body, ctype='application/json'):
        self.send_response(code); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def _json(self, limit):
        n = int(self.headers.get('Content-Length', 0))
        if n > limit: return None
        return json.loads(self.rfile.read(n))
    def do_GET(self):
        if self.path == '/health': return self._send(200, b'{"ok":true}')
        if self.path == '/stt/health': return self._send(200, json.dumps({'enabled': bool(WISPR_KEY or whisper), 'provider': 'wispr' if WISPR_KEY else 'whisper' if whisper else None, 'fallback': 'whisper' if WISPR_KEY and whisper else None}).encode())
        self._send(404, b'{}')
    def do_POST(self):
        if self.path == '/stt': return self.stt()
        if self.path != '/tts': return self._send(404, b'{}')
        try:
            req = self._json(4096)
            if req is None: return self._send(413, b'{"error":"too large"}')
            text, lang = str(req.get('text', '')).strip(), req.get('lang', 'hi')
            if not text or len(text) > MAX_CHARS or lang not in LANGS: return self._send(400, b'{"error":"bad request"}')
            t = time.time(); wav = synth(text, lang)
            print(f'tts {len(text)} chars {time.time()-t:.2f}s', flush=True)
            self._send(200, wav, 'audio/wav')
        except Exception as e:
            print('tts error', e, flush=True); self._send(500, b'{"error":"tts failed"}')
    def stt(self):
        if not (WISPR_KEY or whisper): return self._send(503, b'{"error":"stt not configured"}')  # app falls back to Chrome's recogniser
        try:
            req = self._json(MAX_AUDIO)
            if req is None: return self._send(413, b'{"error":"too large"}')
            audio, lang = req.get('audio', ''), req.get('lang', 'hi')
            if not isinstance(audio, str) or not audio or lang not in STT_LANGS: return self._send(400, b'{"error":"bad request"}')
            base64.b64decode(audio[:64] + '==', validate=False)  # cheap sanity check; Wispr validates the rest
            t = time.time()
            try: text = wispr(audio, lang) if WISPR_KEY else local_stt(audio, lang)
            except Exception as e:  # Wispr down or no internet: local Whisper keeps the kiosk working offline
                if not (WISPR_KEY and whisper): raise
                print('stt wispr failed, using local whisper', type(e).__name__, flush=True); text = local_stt(audio, lang)
            print(f'stt {lang} {len(audio)//1000} KB {time.time()-t:.2f}s', flush=True)  # never log the transcript: it's patient data
            self._send(200, json.dumps({'text': text}).encode())
        except urllib.error.HTTPError as e:
            print('stt upstream', e.code, flush=True); self._send(502, json.dumps({'error': f'wispr {e.code}'}).encode())
        except Exception as e:
            print('stt error', type(e).__name__, flush=True); self._send(502, b'{"error":"stt failed"}')
    def log_message(self, *a): pass

if __name__ == '__main__':
    synth('नमस्ते', 'hi')  # warm up so the first patient doesn't wait
    print(f'voice ready on :8880 (speech-to-text: {"Wispr Flow" if WISPR_KEY else "local Whisper, Hindi + English" if whisper else "off, browser recogniser"})', flush=True)
    ThreadingHTTPServer(('0.0.0.0', 8880), H).serve_forever()
