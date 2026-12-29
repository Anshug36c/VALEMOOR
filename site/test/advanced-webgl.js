async () => {
  const T = await import('three'), g = window.__game, gl = g.renderer.getContext();
  await g.photoscans.ready;
  const w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
  const u=g.post.screen.pass.uniforms;
  const oldCamPos=g.camera.position.clone(), oldCamQuat=g.camera.quaternion.clone();
  const oldShadow=g.renderer.shadowMap.autoUpdate;
  const snap=()=>{ const a=new Uint8Array(w*h*4); gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;};
  const diff=(a,b)=>{let pixels=0,sum=0;for(let i=0;i<a.length;i+=4){const d=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);if(d>2)pixels++;sum+=d;}return {pixels,mean:sum/(w*h*3)};};
  const shot=()=>{g.shadows.update();g.renderer.setRenderTarget(null);g.renderer.render(g.scene,g.camera);return snap();};
  const postShot=()=>{g.shadows.update();g.post.render();return snap();};
  g.renderer.shadowMap.autoUpdate=false;
  const car=g.car, oldSpeed=car.speed, dx=Math.cos(car.heading), dz=Math.sin(car.heading);
  const road=g.scene.getObjectByName('road').material, pom=road.userData.parallax;
  g.assembly.group.visible=false;
  g.camera.position.set(car.x-dx*9,car.y+2.3,car.z-dz*9);
  g.camera.lookAt(car.x+dx*18,car.y+0.1,car.z+dz*18);
  pom.uParallaxScale.value=0;const flat=shot();pom.uParallaxScale.value=0.035;const parallax=diff(flat,shot());pom.uParallaxScale.value=0.035;

  const paint=g.assembly.materials.paintMat;
  const sphere=new T.Mesh(new T.SphereGeometry(2.4,48,32),paint);
  sphere.position.set(car.x,car.y+16,car.z);g.scene.add(sphere);
  g.camera.position.copy(sphere.position).add(new T.Vector3(1.8,1.4,6.2));g.camera.lookAt(sphere.position);
  paint.userData.flake.uFlakeStrength.value=0;const plain=shot();
  paint.userData.flake.uFlakeStrength.value=0.65;const flake=diff(plain,shot());
  paint.userData.flake.uFlakeStrength.value=0.65;g.scene.remove(sphere);sphere.geometry.dispose();

  const center=new T.Vector3(car.x,car.y+20,car.z);
  const groundMat=new T.MeshStandardMaterial({color:0xeeeeee,roughness:0.9});g.shadows.attach(groundMat);
  const ground=new T.Mesh(new T.PlaneGeometry(18,18),groundMat);ground.rotation.x=-Math.PI/2;ground.position.copy(center);ground.receiveShadow=true;
  const caster=new T.Mesh(new T.SphereGeometry(1.3,24,16),groundMat);caster.position.copy(center).add(new T.Vector3(0,2.6,0));caster.castShadow=true;
  g.scene.add(ground,caster);g.camera.position.copy(center).add(new T.Vector3(8,9,12));g.camera.lookAt(center);
  g.renderer.shadowMap.autoUpdate=true;
  for(const l of g.shadows.csm.lights)l.shadow.intensity=0;
  const noShadow=shot();for(const l of g.shadows.csm.lights)l.shadow.intensity=1;
  const csm=diff(noShadow,shot());
  g.scene.remove(ground,caster);ground.geometry.dispose();caster.geometry.dispose();groundMat.dispose();g.renderer.shadowMap.autoUpdate=false;

  const smoke=g.graphics.smoke, fake={x:car.x,y:car.y+10,z:car.z,heading:0,speed:25,slip:0.9,track:1.5,wheelbase:2.5};
  for(let i=0;i<12;i++)smoke.update(0.15,fake);
  g.camera.position.set(fake.x-7,fake.y+2,fake.z+4);g.camera.lookAt(fake.x-1,fake.y+0.8,fake.z);
  smoke.material.uniforms.uSmokeStrength.value=0;const noSmoke=shot();
  smoke.material.uniforms.uSmokeStrength.value=0.85;const smokeDiff=diff(noSmoke,shot());smoke.material.uniforms.uSmokeStrength.value=0.55;

  const photo=g.photoscans.meshes[0], im=new T.Matrix4(), ip=new T.Vector3(), iq=new T.Quaternion(), is=new T.Vector3();
  photo.getMatrixAt(0,im);im.decompose(ip,iq,is);
  g.camera.position.copy(ip).add(new T.Vector3(3,3,5));g.camera.lookAt(ip.clone().add(new T.Vector3(0,0.5,0)));
  g.photoscans.meshes.forEach(m=>m.visible=false);const noPhoto=shot();
  g.photoscans.meshes.forEach(m=>m.visible=true);const photoDiff=diff(noPhoto,shot());

  g.assembly.group.visible=true;
  car.speed=25; // heat and motion now fade to zero for a parked car
  g.camera.position.set(car.x-dx*10,car.y+3.2,car.z-dz*10);
  g.camera.lookAt(car.x,car.y+0.6,car.z);
  u.uAo.value=u.uRays.value=u.uMotion.value=0;u.uHeatStrength.value=0;const noHeat=postShot();
  u.uHeatStrength.value=0.006;const heat=diff(noHeat,postShot());const heatVisibility=u.uHeatVisibility.value;u.uHeatStrength.value=0;

  const canv=document.createElement('canvas');canv.width=128;canv.height=128;const ctx=canv.getContext('2d');
  for(let y=0;y<8;y++)for(let x=0;x<8;x++){ctx.fillStyle=(x+y)%2?'#fff':'#050505';ctx.fillRect(x*16,y*16,16,16);}
  const tex=new T.CanvasTexture(canv);tex.colorSpace=T.SRGBColorSpace;
  const checker=new T.Mesh(new T.PlaneGeometry(3,3),new T.MeshBasicMaterial({map:tex,side:T.DoubleSide}));
  checker.position.set(0,2,-1);g.assembly.group.add(checker);g.assembly.group.updateWorldMatrix(true,true);
  g.camera.position.copy(g.assembly.group.localToWorld(new T.Vector3(0,2,-8)));
  g.camera.lookAt(g.assembly.group.localToWorld(new T.Vector3(0,2,0)));
  u.uMotion.value=1;
  function movingShot(enabled){
    checker.position.x=0;u.uObjectMotion.value=enabled;postShot();
    checker.position.x=0.85;return postShot();
  }
  const without=movingShot(0), withMotion=movingShot(1), objectBlur=diff(without,withMotion);
  const arr=new Uint8Array(w*h*4);g.renderer.readRenderTargetPixels(g.post.objectMotion.target,0,0,w,h,arr);
  let velocityPixels=0,movingPixels=0;
  for(let i=0;i<arr.length;i+=4)if(arr[i+3]>128){velocityPixels++;if(Math.abs(arr[i]-128)>2||Math.abs(arr[i+1]-128)>2)movingPixels++;}
  g.assembly.group.remove(checker);checker.geometry.dispose();checker.material.dispose();tex.dispose();
  g.camera.position.copy(oldCamPos);g.camera.quaternion.copy(oldCamQuat);car.speed=oldSpeed;
  u.uAo.value=u.uRays.value=u.uMotion.value=u.uObjectMotion.value=1;u.uHeatStrength.value=0.0012;
  g.renderer.shadowMap.autoUpdate=oldShadow;
  return {parallax,flake,csm,smoke:smokeDiff,smokeActive:smoke.active,photo:photoDiff,heat,heatVisibility,objectBlur,velocityPixels,movingPixels, gl:gl.getError(),
   cubeCycles:g.graphics.carReflection.cycles,cubeAssigned:paint.envMap===g.graphics.carReflection.target.texture};
}
