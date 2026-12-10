import subprocess
import sys

print("Installing requirements…")
subprocess.run([sys.executable, "-m", "pip", "install", "-r", "requirements.txt"], check=True)

print("Installing Playwright browsers…")
subprocess.run([sys.executable, "-m", "playwright", "install", "chromium"], check=True)

print("\nFetching the hand-tracking model for gesture control…")
try:
    from core.gesture_engine import GestureEngine
    ok = GestureEngine(on_gesture=lambda *a: None)._ensure_model()
    print("✅ Hand model ready." if ok else "⚠️  Could not download it now — JARVIS will retry on first start.")
except Exception as e:
    print(f"⚠️  Skipped ({e}) — JARVIS will fetch it on first start.")

print("\n✅ Setup complete!")
print("   python main.py                → start JARVIS Mark XL")
print("   python install_autostart.py   → double-clap to open JARVIS after every login")
