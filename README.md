# Asciify (web)

**Try it live: [vinayak.stream/tools/asciify](https://www.vinayak.stream/tools/asciify/)**

Turn images, video and text into ASCII wallpapers, right in your browser. Your files stay on your device — nothing is uploaded.

This is the web version of [Asciify](https://github.com/vinayak0077/Asciify), the Rust desktop app. The core conversion runs as WebAssembly (`asciify-wasm/`), with an editor, a library for saved work, and export.

## Run it yourself

No build step for the front end. Clone the repo and serve the folder with any static server:

```sh
git clone https://github.com/vinayak0077/Asciify-web.git
cd Asciify-web
python -m http.server 8000
```

Then open <http://localhost:8000>.

## Related

- Desktop app (Rust, downloadable Windows build): [vinayak0077/Asciify](https://github.com/vinayak0077/Asciify)

---

Built by [Vinayak Sharma](https://www.vinayak.stream/).
