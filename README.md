# Laptop Sonar

Local acoustic presence detector. It plays several tones at once from the laptop speaker, listens with the laptop microphone, and shows **DETECTED** when the combined echo change crosses the threshold.

## How to run

From this folder:

```bash
python3 -m http.server 8765
```

Then open [http://localhost:8765](http://localhost:8765) in Chrome, Edge, or Firefox.

Microphone access needs a secure context. `localhost` is fine. Opening `index.html` as a `file://` page will not work.

No install step is required beyond Python 3, which ships on most laptops. If you prefer Node:

```bash
npx --yes serve -l 8765
```

## Permission to grant

When the browser asks, allow **microphone** access for this page.

The app asks for the mic with echo cancellation, noise suppression, and auto gain turned off, so it can hear the speaker tones and their echoes. If you deny permission, the page explains how to allow it and try again.

Also unmute the laptop and turn the speakers up. Keep the built-in microphone uncovered.

## How to test detection

1. Start the server and open the page.
2. Click **Start sonar** and allow the microphone.
3. Wait through the short probe and calibration. Stay still and keep the area in front of the screen clear.
4. Confirm the page lists several tones at once, with a spectrum marker for each one.
5. Move a hand, or lean in and out, about 20–50 cm in front of the laptop.
6. The large status should switch from **NOT DETECTED** to **DETECTED**. The **Combined change** meter should rise, and the per-tone echo readings should move.
7. Step away and hold still. After a moment it should return to **NOT DETECTED**.
8. Use **Recalibrate** if the room, volume, or laptop position changes.

## Detection method

True ultrasonic sonar (above about 20 kHz) is unreliable on typical laptop speakers and microphones. Many laptop audio paths roll off in the high teens, and the operating system or browser may filter those frequencies.

This app uses a local multitone approach:

- Briefly probe candidate frequencies from 18.5 kHz down to 6.5 kHz.
- Keep three or four tones the hardware can hear, then play those tones **at the same time**.
- Measure the microphone energy at each tone separately.
- Calibrate an empty-scene baseline and noise level for every tone.
- Combine the per-tone echo changes into one score.
- Flag **DETECTED** when that combined change stays above the threshold.

Playing several tones together can help when one frequency is weak, masked, or sitting in a null of the laptop speaker/mic path. A person moving in front of the screen often disturbs more than one reflection path, so the combined score is less dependent on a single fragile tone.

You may hear a faint cluster of high tones, especially on the fallback frequencies. Lower the **Speaker volume** slider if it is annoying.

## Limits

- This is presence / motion near the laptop, not a measured distance or a camera-quality person detector.
- Multitone can be more robust than one tone, but it is still acoustic presence detection, not ranging.
- Fans, music, typing, or a second person walking by can trip it.
- Headphones break the speaker-to-mic path. Use the built-in speakers.
- Some browsers still apply audio processing even when asked not to, which weakens detection.
- Very quiet speakers, a muted output, or a blocked microphone will prevent tone lock.
- Recalibrate after moving the laptop or changing volume.
