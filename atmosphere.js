(() => {
  const anchor=document.getElementById('createLink')
  const face=anchor.firstElementChild
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  let x=0,y=0,tx=0,ty=0,frame=0
  function tick() {
    x+=(tx-x)*.24
    y+=(ty-y)*.24
    const done=Math.abs(tx-x)+Math.abs(ty-y)<.08
    if(done){x=tx;y=ty}
    face.style.transform='translate3d('+x+'px,'+y+'px,0)'
    frame=done?0:requestAnimationFrame(tick)
  }
  function rest(){
    tx=ty=0
    if(!frame) frame=requestAnimationFrame(tick)
  }
  anchor.addEventListener('pointermove',e=>{
    if(e.pointerType!=='mouse'||reduce.matches||document.getElementById('calm').checked) return
    const b=anchor.getBoundingClientRect()
    tx=((e.clientX-b.left)/b.width-.5)*10
    ty=((e.clientY-b.top)/b.height-.5)*6
    if(!frame) frame=requestAnimationFrame(tick)
  })
  for(const name of ['pointerleave','pointercancel','blur'])anchor.addEventListener(name,rest)
})()
