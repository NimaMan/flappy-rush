# Flappy Rush

A self-contained Flappy Bird-style browser game built with HTML, CSS, and canvas. It can run directly in a browser, be installed as a PWA, or be wrapped as an Android app.

Open `index.html` in a browser to play. Controls:

- Click, tap, Space, Arrow Up, or W to flap.
- Press M to toggle generated sound effects.

The game stores best score and total coins in `localStorage`.

## Android

Build the APK:

```bash
./android/build-apk.sh
```

Build the Google Play Android App Bundle:

```bash
./android/build-aab.sh
```
