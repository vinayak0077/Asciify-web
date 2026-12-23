// UI chrome only: screens, readouts, motion. No processing yet.
const $ = id => document.getElementById(id)

function screen() {
  const lib = location.hash === '#library'
  $('library').hidden = !lib
  $('editor').hidden = lib
  $('navLibrary').toggleAttribute('aria-current', lib)
  $('navEditor').toggleAttribute('aria-current', !lib)
  scrollTo(0, 0)
}
addEventListener('hashchange', screen)
screen()

for (const input of document.querySelectorAll('input[type=range][data-unit], input[type=range][data-signed], #boost')) {
  const out = document.querySelector(`output[for="${input.id}"]`)
  if (!out) continue
  input.addEventListener('input', () => {
    const v = input.value
    out.value = ('signed' in input.dataset && v >= 0 ? '+' : '') + v + (input.dataset.unit ?? '')
  })
}

$('save').onclick = () => $('saveDialog').showModal()

const calm = $('calm')
calm.checked = matchMedia('(prefers-reduced-motion: reduce)').matches
const still = () => calm.checked

function applyMotion() {
  document.documentElement.classList.toggle('calm', still())
  if (still()) document.querySelectorAll('.mag').forEach(b => (b.style.transform = ''))
}
calm.addEventListener('change', applyMotion)
applyMotion()

for (const b of document.querySelectorAll('.mag')) {
  b.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || still() || b.disabled) return
    const r = b.getBoundingClientRect()
    b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.12}px, ${(e.clientY - r.top - r.height / 2) * 0.2}px)`
  })
  b.addEventListener('pointerleave', () => (b.style.transform = ''))
}

// Call after drawing a new preview on #canvas.
export function reveal() {
  $('empty').hidden = true
  const p = $('preview')
  p.classList.remove('reveal')
  void p.offsetWidth // restart the animation
  p.classList.add('reveal')
}

// kind: 'image' | 'video' | 'text' | 'rhai', mirrors FileKind in the Rust app.
export function setKind(kind) {
  document.body.dataset.kind = kind
  $('textSettings').hidden = kind !== 'text'
}
