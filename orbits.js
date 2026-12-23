// Perspective projection of a tilted orbital plane. Sizes and periods are illustrative.
(() => {
  const sky=document.getElementById('skyArt')
  const canvas=document.createElement('canvas')
  let ctx=canvas.getContext('2d')
  if(!ctx) return
  sky.append(canvas)
  const still=matchMedia('(prefers-reduced-motion: reduce)')
  const calm=document.getElementById('calm')
  const {sin,cos,PI,sqrt,abs,min,max}=Math, tau=2*PI
  const planets=[
    [112,9,24,2.8],[168,14,38,5.3],[230,16,52,1.1],[296,12,68,3.7],
    [410,39,96,.24],[544,32,134,2.85],[668,22,177,5.6],[790,20,218,3.66]
  ]
  let w,h,unit,cx,cy,layer,core,tilt,clock=0,last=0,frame,seed
  const rand=()=> (seed=seed*16807%2147483647)/2147483647
  function project(d,a) {
    const x=d*cos(a),y=d*sin(a)*.39,z=d*sin(a)*.921
    const k=unit*1900/(1900-z)
    return {x:cx+k*(x*cos(tilt)+y*sin(tilt)),y:cy+k*(y*cos(tilt)-x*sin(tilt)),z,k}
  }
  function disc(g,x,y,r,color){
    g.beginPath();g.arc(x,y,r,0,tau);g.fillStyle=color;g.fill()
  }
  function resize(){
    w=innerWidth;h=innerHeight
    const ratio=min(devicePixelRatio||1,1.5)
    unit=min(w/1390,h/810)
    tilt=w<h*.8?1.18:.193
    if(w<750) unit=min(w/900,h/750)
    cx=w*.48;cy=h*(w<750?.57:.66)
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio)
    ctx.setTransform(ratio,0,0,ratio,0,0)
    layer=document.createElement('canvas')
    layer.width=canvas.width;layer.height=canvas.height
    const g=layer.getContext('2d')
    g.scale(ratio,ratio)
    seed=731
    g.fillStyle='#090909';g.fillRect(0,0,w,h)
    for(let i=0;i<w*h/2300;i++){
      const x=rand()*w,y=rand()*h
      g.globalAlpha=.09+rand()*.32
      if(i%19===0){g.font='10px monospace';g.fillStyle='#bbb';g.fillText('+',x,y)}
      else disc(g,x,y,.3+rand()*.6,'#ccc')
    }
    g.globalAlpha=1
    for(const [d] of planets){
      const n=Math.ceil(tau*d*unit/7)
      g.font='9px monospace';g.textAlign='center';g.textBaseline='middle'
      for(let i=0;i<n;i++){
        const p=project(d,tau*i/n)
        g.fillStyle=p.z>0?'#646464':'#383838'
        g.fillText(i%9===0?'+':'.',p.x,p.y)
      }
    }
    for(let i=0;i<900;i++){
      const p=project(341+rand()*29,rand()*tau)
      disc(g,p.x,p.y,rand()*.95*p.k,'#414141')
    }
    const glow=g.createRadialGradient(cx,cy,0,cx,cy,186*unit)
    glow.addColorStop(0,'#ffffff42');glow.addColorStop(.45,'#ffffff10');glow.addColorStop(1,'#ffffff00')
    disc(g,cx,cy,186*unit,glow)
    // Cache the sun separately so nearer planets can cross its face.
    core=document.createElement('canvas')
    core.width=core.height=Math.ceil(146*unit*ratio)
    const screen=ctx
    ctx=core.getContext('2d')
    ctx.scale(ratio,ratio)
    sphere({x:73*unit,y:73*unit,k:unit},66,-1)
    ctx=screen
    draw()
  }
  function sphere(p,r,id){
    const x=p.x,y=p.y,R=max(4,r*p.k),sun=id<0
    function rings(front){
      ctx.save();ctx.translate(x,y);ctx.rotate(-.38)
      for(let j=0;j<7;j++){
        ctx.beginPath();ctx.ellipse(0,0,R*(1.28+j*.118),R*(.35+j*.033),0,front?0:PI,front?PI:tau)
        ctx.strokeStyle=j===4?'#222':'#858585';ctx.lineWidth=max(.65,R*.033);ctx.stroke()
      }
      ctx.restore()
    }
    if(id===5) rings(false)
    disc(ctx,x,y,R,sun?'#252525':'#0c0c0c')
    const step=max(2.2,min(5,R/6))
    ctx.font=step*1.45+'px monospace';ctx.textAlign='center';ctx.textBaseline='middle'
    const light=Math.atan2(cy-y,cx-x)
    const chars='.:;+=xX#%@'
    for(let j=-Math.floor(R/step);j<=R/step;j++){
      const v=j*step/R
      for(let i=-Math.floor(R/step);i<=R/step;i++){
        const u=i*step/R,q=u*u+v*v
        if(q>1)continue
        const z=sqrt(1-q)
        const band=sin(23*v+sin(4*u+clock*.17)+3*z)
        const lum=sun?.67+.16*band+.1*sin(15*u+clock*.35+v*7):
          .16+.72*max(0,u*cos(light)+v*sin(light)-.35*sin(p.a)*z)+.13*(1-z)+band*(id===4?.17:.07)
        const b=min(1,max(.06,lum))
        ctx.fillStyle='rgba(230,230,230,'+(.13+.6*b)+')'
        ctx.fillText(chars[Math.floor(9*b)],x+i*step,y+j*step)
      }
    }
    if(id===5) rings(true)
  }
  function draw(){
    ctx.drawImage(layer,0,0,w,h)
    const bodies=planets.map(([d,r,period,phase],id)=>{
      const a=phase+tau*clock/period
      return {...project(d,a),r,id,a}
    })
    bodies.push({x:cx,y:cy,z:0,k:unit,r:66,id:-1})
    bodies.sort((a,b)=>a.z-b.z).forEach(p=>{
      if(p.id<0) ctx.drawImage(core,cx-73*unit,cy-73*unit,146*unit,146*unit)
      else sphere(p,p.r,p.id)
    })
  }
  function loop(t){
    if(t-last>=1000/30){
      if(last)clock+=min(.12,(t-last)/1000)
      last=t;draw()
    }
    frame=requestAnimationFrame(loop)
  }
  function motion(){
    cancelAnimationFrame(frame);last=0
    if(!document.hidden&&!still.matches&&!calm?.checked) frame=requestAnimationFrame(loop)
  }
  window.addEventListener('resize',resize)
  document.addEventListener('visibilitychange',motion)
  calm?.addEventListener('change',motion)
  still.addEventListener('change',motion)
  resize();motion()
})()
