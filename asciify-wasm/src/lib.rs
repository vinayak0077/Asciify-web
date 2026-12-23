//! wasm-bindgen wrapper around the desktop app's modules.
mod convert;
mod render;
mod script;
mod settings;
mod text;

use convert::AsciiGrid;
use image::{Rgb, RgbImage};
use render::Renderer;
use settings::{ColorStyle, Resolution, Settings};
use std::io::Cursor;
use wasm_bindgen::prelude::*;

const THUMB_W: u32 = 288;
const THUMB_H: u32 = 162;
const THUMB_COLS: u32 = 56;
const MAX_SOURCE_SIDE: u32 = 1600;
const MAX_TEXT_BYTES: usize = 200 * 1024;

enum Source {
    None,
    Image(RgbImage),
    /// `drawn` is the text rendered with (text_px, text_wrap).
    Text { text: String, drawn: Option<(f32, u32, RgbImage)> },
    Script(String),
}

#[wasm_bindgen]
pub struct Engine {
    source: Source,
    big: Renderer,
    thumb: Renderer,
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Engine {
        Engine { source: Source::None, big: Renderer::new(), thumb: Renderer::new() }
    }

    /// A failed load leaves nothing loaded, like the desktop app.
    pub fn load_image(&mut self, bytes: &[u8]) -> Result<(), JsError> {
        self.source = Source::None;
        self.source = Source::Image(decode_image(bytes).map_err(js)?);
        Ok(())
    }

    pub fn load_text(&mut self, bytes: &[u8]) -> Result<(), JsError> {
        self.source = Source::None;
        self.source = Source::Text { text: read_text(bytes).map_err(js)?, drawn: None };
        Ok(())
    }

    /// Returns true if the script's output changes with `t`. Script errors surface in `render`.
    pub fn load_script(&mut self, bytes: &[u8]) -> Result<bool, JsError> {
        self.source = Source::None;
        let code = read_script(bytes).map_err(js)?;
        let animated = is_animated(&code);
        self.source = Source::Script(code);
        Ok(animated)
    }

    /// One video frame. Call `thumbnails` after the first frame only: they always show frame 0.
    pub fn load_frame(&mut self, rgba: &[u8], width: u32, height: u32) -> Result<(), JsError> {
        self.source = Source::None;
        self.source = Source::Image(flatten(rgba, width, height).map_err(js)?);
        Ok(())
    }

    /// RGBA pixels, `width * height * 4` bytes. `t` (seconds) only matters for scripts.
    pub fn render(&mut self, settings_json: &str, t: f64, width: u32, height: u32) -> Result<Vec<u8>, JsError> {
        if width == 0 || height == 0 {
            return Err(js("Invalid output size.".into()));
        }
        let s = parse_settings(settings_json);
        // shortcut: the grid is rebuilt on every call; cache it if style switching lags.
        let grid = self.grid(&s, s.width, t).map_err(js)?;
        Ok(rgba(&self.big.render(&grid, s.style, width, height)))
    }

    /// Four 288x162 RGBA images back to back, in Green, White, Grey, Color order.
    pub fn thumbnails(&mut self, settings_json: &str) -> Result<Vec<u8>, JsError> {
        let s = parse_settings(settings_json);
        let grid = self.grid(&s, s.width.min(THUMB_COLS), 0.0).map_err(js)?;
        Ok(ColorStyle::ALL
            .iter()
            .flat_map(|&style| rgba(&self.thumb.render(&grid, style, THUMB_W, THUMB_H)))
            .collect())
    }

    /// [width, height] of the exported frame.
    pub fn output_size(&mut self, settings_json: &str) -> Result<Vec<u32>, JsError> {
        let s = parse_settings(settings_json);
        let (w, h) = match self.source {
            Source::Script(_) => (16, 9),
            _ => self.image(&s).map_err(js)?.dimensions(),
        };
        let (w, h) = output_size(s.resolution, w, h);
        Ok(vec![w, h])
    }
}

impl Engine {
    /// The source picture; text is redrawn only when its size settings change.
    fn image(&mut self, s: &Settings) -> Result<&RgbImage, String> {
        match &mut self.source {
            Source::Image(img) => Ok(img),
            Source::Text { text, drawn } => {
                if !matches!(drawn, Some((px, wrap, _)) if (*px, *wrap) == (s.text_px, s.text_wrap)) {
                    *drawn = None;
                }
                let (_, _, img) = drawn.get_or_insert_with(|| {
                    (s.text_px, s.text_wrap, text::text_to_image(text, s.text_px, s.text_wrap))
                });
                Ok(img)
            }
            _ => Err("No image is loaded.".into()),
        }
    }

    fn grid(&mut self, s: &Settings, cols: u32, t: f64) -> Result<AsciiGrid, String> {
        if let Source::Script(code) = &self.source {
            return script_grid(code, cols, t);
        }
        let img = self.image(s)?;
        Ok(convert::image_to_grid_adj(img, cols, s.charset, s.invert, &s.adjust))
    }
}

fn js(message: String) -> JsError {
    JsError::new(&message)
}

/// Same as `Settings::load`: bad JSON means defaults, and values are clamped.
fn parse_settings(json: &str) -> Settings {
    let mut s: Settings = serde_json::from_str(json).unwrap_or_default();
    s.sanitize();
    s
}

fn decode_image(bytes: &[u8]) -> Result<RgbImage, String> {
    let friendly = |e: &dyn std::fmt::Display| format!("Couldn't open this image: {e}");
    let img = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| friendly(&e))?
        .decode()
        .map_err(|e| friendly(&e))?;
    let img = if img.width().max(img.height()) > MAX_SOURCE_SIDE { img.thumbnail(MAX_SOURCE_SIDE, MAX_SOURCE_SIDE) } else { img };
    let img = img.to_rgba8();
    flatten(img.as_raw(), img.width(), img.height())
}

/// Flatten transparency onto black.
fn flatten(rgba: &[u8], width: u32, height: u32) -> Result<RgbImage, String> {
    if width == 0 || height == 0 || rgba.len() as u64 != width as u64 * height as u64 * 4 {
        return Err("Invalid video frame.".into());
    }
    let mut out = RgbImage::new(width, height);
    for (dst, p) in out.pixels_mut().zip(rgba.chunks_exact(4)) {
        let a = p[3] as u16;
        *dst = Rgb([0, 1, 2].map(|k| (p[k] as u16 * a / 255) as u8));
    }
    Ok(out)
}

fn rgba(img: &RgbImage) -> Vec<u8> {
    img.pixels().flat_map(|p| [p[0], p[1], p[2], 255]).collect()
}

fn read_text(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MAX_TEXT_BYTES {
        return Err("This text file is too big. The limit is 200 KB.".into());
    }
    let s = std::str::from_utf8(bytes).map_err(|_| "This text file isn't valid UTF-8. Save it as UTF-8 and try again.")?;
    Ok(s.trim_start_matches('\u{feff}').to_owned())
}

fn read_script(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MAX_TEXT_BYTES {
        return Err("This script is too big. The limit is 200 KB.".into());
    }
    let s = std::str::from_utf8(bytes)
        .map_err(|_| "Couldn't read this script as UTF-8 text: stream did not contain valid UTF-8")?;
    Ok(s.trim_start_matches('\u{feff}').to_owned())
}

/// On wasm a panic aborts instead of unwinding: JS must discard the worker after a trap.
fn script_grid(src: &str, cols: u32, t: f64) -> Result<AsciiGrid, String> {
    let rows = convert::rows_for(cols, 16, 9);
    std::panic::catch_unwind(|| script::run_script(src, cols, rows, t))
        .unwrap_or_else(|_| Err("The script crashed. Check it for mistakes.".into()))
}

fn is_animated(code: &str) -> bool {
    let look = |t| script_grid(code, 48, t).ok().map(|g| g.cells.iter().map(|c| (c.ch, c.rgb)).collect::<Vec<_>>());
    let first = look(0.0);
    [0.1, 0.7, 2.3, 11.9].into_iter().any(|t| look(t) != first)
}

/// Copied from export.rs (the rest of that file needs ffmpeg).
fn output_size(res: Resolution, src_w: u32, src_h: u32) -> (u32, u32) {
    let h = match res {
        Resolution::P720 => 720u64,
        Resolution::P1080 => 1080,
        Resolution::P1440 => 1440,
    };
    let (sw, sh) = (src_w.max(1) as u64, src_h.max(1) as u64);
    let w = (h * sw).div_ceil(sh);
    let even = |v: u64| ((v + 1) & !1) as u32;
    (even(w), even(h))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_renders_and_sizes() {
        let mut e = Engine::new();
        assert!(e.load_frame(&[255; 16 * 9 * 4], 16, 9).is_ok());
        assert_eq!(e.render("{}", 0.0, 320, 180).ok().unwrap().len(), 320 * 180 * 4);
        assert_eq!(e.thumbnails("{}").ok().unwrap().len(), 4 * 288 * 162 * 4);
        assert_eq!(e.output_size(r#"{"resolution":"P720"}"#).ok().unwrap(), [1280, 720]);
    }

    #[test]
    fn script_animation_and_errors() {
        assert!(!is_animated(r##"fn cell(x, y, cols, rows, t) { "#" }"##));
        assert!(is_animated(r#"fn cell(x, y, cols, rows, t) { if t > 0.5 { "a" } else { "b" } }"#));
        assert_eq!(read_script(&vec![b' '; MAX_TEXT_BYTES + 1]).unwrap_err(), "This script is too big. The limit is 200 KB.");
    }
}
