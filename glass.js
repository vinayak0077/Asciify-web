(() => {
  const get = id => document.getElementById(id)
  const library = get('library')
  function layout() {
    const cards = new Set()
    const term = get('query')?.value.trim().toLowerCase() || ''
    // Both bundled and user-created collections can be inserted after startup.
    for (const preview of library.querySelectorAll('canvas, video, img, picture')) {
      const card = preview.closest('li, article, .card, [data-wallpaper]') ||
        preview.closest('div,section,figure')
      if (card && card !== library && card.id !== 'grid') cards.add(card)
    }
    for (const card of library.querySelectorAll('#grid > li, .card, article')) {
      if (!card.querySelector('li, article, .card')) cards.add(card)
    }
    let matches = 0
    for (const card of cards) {
      card.parentElement.classList.add('wall-grid')
      card.classList.add('wall-tile')
      const match = card.textContent.toLowerCase().includes(term)
      card.classList.toggle('filtered', !match)
      if (match) matches++
    }
    const count = get('total')
    const label = matches + (matches === 1 ? ' wallpaper' : ' wallpapers')
    if (count && count.textContent !== label) count.textContent = label
    if (get('noMatch')) get('noMatch').hidden = !term || !cards.size || !!matches
  }
  get('query')?.addEventListener('input',layout)
  new MutationObserver(layout).observe(library,{childList:true,subtree:true,characterData:true})
  layout()
  const workspace = get('mediaWorkspace')
  function setMedia(visible) {
    workspace.hidden = !visible
    workspace.style.display = visible ? 'grid' : 'none'
  }
  get('file').addEventListener('change', event => {
    if (event.target.files?.length) setMedia(true)
  }, true)
  get('drop').addEventListener('drop', event => {
    if (event.dataTransfer?.files?.length) setMedia(true)
  }, true)
  get('clear').addEventListener('click', () => setMedia(false), true)

  // The app can also open a saved wallpaper without a file input event.
  const empty = get('empty')
  new MutationObserver(records => {
    if (records.some(record => (record.oldValue !== null) !== empty.hidden)) {
      setMedia(empty.hidden)
    }
  }).observe(empty, {attributes:true, attributeOldValue:true, attributeFilter:['hidden']})
})()

;(() => {
  const width = document.getElementById('width')
  const library = document.getElementById('library')
  const density = document.getElementById('density')
  density.addEventListener('click', () => {
    const large = library.classList.toggle('large')
    density.setAttribute('aria-pressed',String(large))
    density.textContent = large ? 'Smaller cards' : 'Larger cards'
  })
  // Apply the new starting width after the editor restores its settings.
  document.addEventListener('DOMContentLoaded', () => {
    width.value = '240'
    for (const type of ['input','change']) width.dispatchEvent(new Event(type,{bubbles:true}))
    document.querySelector('output[for="width"]').textContent = width.value + ' cols'
  }, {once:true})
  document.querySelectorAll('#settings section').forEach(section => {
    const heading = section.querySelector('h2')
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = heading.textContent
    heading.replaceChildren(button)
    function expand(open) {
      section.classList.toggle('folded', !open)
      button.setAttribute('aria-expanded',String(open))
    }
    expand(['ascii','textSettings'].includes(section.id))
    button.onclick = () => expand(section.classList.contains('folded'))
  })
})()

;(() => {
  const nav = document.querySelector('nav')
  function slide() {
    nav.classList.toggle('right',location.hash === '#library')
  }
  slide()
  window.addEventListener('hashchange',slide)
  const library = document.getElementById('library')
  const transfer = document.getElementById('transfer')
  const menu = document.getElementById('transferMenu')
  // Keep the original handlers on controls created by library.js.
  function organize() {
    for (const b of library.querySelectorAll('button, a[download]')) {
      const name = b.textContent.trim().toLowerCase()
      if (/^(open|download)\b/.test(name)) {
        b.dataset.action = name.startsWith('open') ? 'open' : 'download'
      }
      if (!/^(export library|import zip|import folder)$/.test(name) || menu.contains(b)) continue
      const group = b.parentElement
      if (group !== library && !group.querySelector('canvas,ul,section,h2,#query') &&
          group.querySelectorAll('button').length >= 2 &&
          [...group.querySelectorAll('button')].every(x=>/^(import|export) /i.test(x.textContent.trim()))) {
        menu.replaceChildren(group)
      } else {
        menu.append(b)
      }
      transfer.hidden = false
    }
  }
  organize()
  new MutationObserver(organize).observe(library,{childList:true,subtree:true,characterData:true})
  document.addEventListener('click', e => {
    if (!transfer.contains(e.target) || e.target.closest('#transferMenu button')) transfer.open = false
  })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && transfer.open) {
      transfer.open = false
      transfer.querySelector('summary').focus()
    }
  })
})()

// Keep the engine's select as the source of truth, including saved presets.
;(() => {
  const select = document.getElementById('charset')
  const root = select.parentElement
  if (!root) return
  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.id = 'charset-toggle'
  trigger.setAttribute('aria-haspopup','listbox')
  trigger.setAttribute('aria-controls','charset-options')
  trigger.setAttribute('aria-labelledby','charset-title charset-toggle')
  const list = document.createElement('div')
  list.id = 'charset-options'
  list.setAttribute('role','listbox')
  list.setAttribute('aria-labelledby','charset-title')
  list.hidden = true
  const samples = {classic:'.:-=+*#@',blocks:'░▒▓█',minimal:'· + #'}
  function row(target, name) {
    const sample = document.createElement('span')
    sample.setAttribute('aria-hidden','true')
    sample.textContent = samples[name.toLowerCase()] || ''
    target.replaceChildren(name,sample)
  }
  function close() {
    list.hidden = true
    trigger.setAttribute('aria-expanded','false')
  }
  function sync() {
    trigger.disabled = select.disabled || !select.options.length
    row(trigger, select.selectedOptions[0]?.label || 'Select charset')
    Array.from(list.children).forEach((item,i) => {
      item.setAttribute('aria-selected',String(i === select.selectedIndex))
      item.disabled = select.options[i]?.disabled || false
    })
    if (trigger.disabled) close()
  }
  function rebuild() {
    list.replaceChildren()
    Array.from(select.options).forEach((option,i) => {
      const item = document.createElement('button')
      item.type = 'button'
      item.tabIndex = -1
      item.setAttribute('role','option')
      row(item,option.label)
      item.onclick = () => {
        close()
        trigger.focus({preventScroll:true})
        if (select.selectedIndex === i) return
        select.selectedIndex = i
        sync()
        for (const type of ['input','change']) select.dispatchEvent(new Event(type,{bubbles:true}))
      }
      list.append(item)
    })
    sync()
  }
  function open() {
    sync()
    if (trigger.disabled) return
    list.hidden = false
    trigger.setAttribute('aria-expanded','true')
    list.querySelector('[aria-selected=true]:enabled')?.focus()
  }
  trigger.onclick = () => list.hidden ? open() : close()
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault()
      close()
      trigger.focus()
      return
    }
    if (!['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return
    e.preventDefault()
    const items = Array.from(list.querySelectorAll('button:enabled'))
    if (!items.length) return
    if (list.hidden) {open();return}
    const pos = items.indexOf(document.activeElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length-1 :
      (pos + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next].focus()
  })
  root.addEventListener('focusout',e => {if(e.relatedTarget && !root.contains(e.relatedTarget)) close()})
  document.addEventListener('pointerdown',e => {if(!root.contains(e.target)) close()})
  select.addEventListener('input',sync)
  select.addEventListener('change',sync)
  new MutationObserver(rebuild).observe(select,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['disabled','label','selected']})
  close()
  rebuild()
  root.append(trigger,list)
  document.getElementById('charset-title').htmlFor = trigger.id
  select.hidden = true
})()
