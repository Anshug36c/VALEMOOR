// Real-WebGL M12 regression probes. Uses default effect strengths and a
// stationary camera; controlled geometry verifies actual framebuffer changes.
async () => {
 const T=await import('three'), g=window.__game, gl=g.renderer.getContext();
 const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
 const original={pos:g.camera.position.clone(),quat:g.camera.quaternion.clone(),shadow:g.renderer.shadowMap.autoUpdate,
  skyVisible:g.sky.dome.visible,radii:g.shadows.lights.map(l=>l.shadow.radius)};
 const u=g.post.screen.pass.uniforms, keys=['uAo','uRays','uMotion','uVolumeStrength','uVolumeShadowStrength','uHeatStrength'];
 const oldU=Object.fromEntries(keys.map(k=>[k,u[k].value])); const bloom=g.post.bloom, oldBloom=bloom.strength;
 function diff(a,b){let pixels=0,sum=0;for(let i=0;i<a.length;i+=4){const d=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);if(d>2)pixels++;sum+=d;}return {pixels,mean:sum/(w*h*3)};}
 function read(){const a=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;}
 function direct(){g.shadows.update();g.renderer.setRenderTarget(null);g.renderer.render(g.scene,g.camera);return read();}
 function post(){g.shadows.update();g.post.render();return read();}
 function aim(pos,target){g.camera.position.copy(pos);g.camera.lookAt(target);g.camera.updateMatrixWorld();g.sky.follow(g.camera.position);g.water.update(0,g.camera.position);}
 g.renderer.shadowMap.autoUpdate=true;
 u.uAo.value=u.uRays.value=u.uMotion.value=u.uHeatStrength.value=u.uVolumeStrength.value=0;
 bloom.strength=0;
 const center=new T.Vector3(g.car.x,g.car.y+35,g.car.z);
 const groundMat=new T.MeshStandardMaterial({color:0xc8c8c8,roughness:1});g.shadows.attach(groundMat);
 const ground=new T.Mesh(new T.PlaneGeometry(1000,1000),groundMat);ground.rotation.x=-Math.PI/2;ground.position.copy(center);ground.receiveShadow=true;
 const ball=new T.Mesh(new T.SphereGeometry(2,24,16),groundMat);ball.position.copy(center).add(new T.Vector3(0,5,0));ball.castShadow=true;
 g.scene.add(ground,ball); aim(center.clone().add(new T.Vector3(0,13,22)),center);
 g.shadows.lights.forEach(l=>l.shadow.radius=0);const hard=direct();
 g.shadows.lights.forEach(l=>l.shadow.radius=3.2);const pcss=diff(hard,direct());
 const hidden=[];for(const child of g.scene.children){if(child!==ground && child!==ball && !child.isLight){hidden.push([child,child.visible]);child.visible=false;}}
 ball.position.y=center.y+1.9;u.uAo.value=0;const aoOff=post();u.uAo.value=1;const aoOn=post();
 const gtao=diff(aoOff,aoOn);let aoDark=0,aoBright=0,contactMid=0;
 for(let i=0;i<aoOff.length;i+=4){const d=(aoOff[i]+aoOff[i+1]+aoOff[i+2])-(aoOn[i]+aoOn[i+1]+aoOn[i+2]);if(d>3)aoDark++;else if(d < -3)aoBright++;const k=i/4,x=k%w,y=Math.floor(k/w);if(d>3&&x>w*.35&&x<w*.65&&y>h*.35&&y<h*.65)contactMid++;}
 ball.visible=false;u.uAo.value=0;const planeOff=post(),planeOff2=post(),baseline=diff(planeOff,planeOff2);u.uAo.value=1;const planeOn=post(),planeAo=diff(planeOff2,planeOn);let planeMid=0;
 for(let y=Math.floor(h*.35);y<Math.floor(h*.65);y++)for(let x=Math.floor(w*.35);x<Math.floor(w*.65);x++){let i=(y*w+x)*4;let d=Math.abs(planeOff[i]-planeOn[i])+Math.abs(planeOff[i+1]-planeOn[i+1])+Math.abs(planeOff[i+2]-planeOn[i+2]);if(d>3)planeMid++;}ball.visible=true;
 for(const [child,visible] of hidden)child.visible=visible;
 u.uAo.value=0;
 g.scene.remove(ground,ball);ground.geometry.dispose();ball.geometry.dispose();groundMat.dispose();

 const rockMat=g.props.meshes[5].material,rockGeo=g.props.meshes[5].geometry;
 const oldScale=rockMat.displacementScale,oldBias=rockMat.displacementBias;
 const rock=new T.Mesh(rockGeo,rockMat);rock.position.copy(center);rock.scale.setScalar(3);rock.castShadow=true;rock.receiveShadow=true;
 let rockShadow=false;rock.onBeforeShadow=(_r,_o,_c,_s,_g,mat)=>{if(mat.displacementMap===rockMat.displacementMap && mat.displacementScale>0)rockShadow=true;};
 g.scene.add(rock);aim(center.clone().add(new T.Vector3(0,2,10)),center);
 rockMat.displacementScale=0;rockMat.displacementBias=0;const flat=direct();
 rockMat.displacementScale=oldScale;rockMat.displacementBias=oldBias;const displacement=diff(flat,direct());
 g.scene.remove(rock);

 const canopy=g.props.meshes[1],leaf=canopy.material,leafAlpha=leaf.alphaTest,oldBefore=canopy.onBeforeShadow;
 let leafShadow=false;canopy.onBeforeShadow=(_r,_o,_c,_s,_g,mat)=>{if(mat.map===g.props.leafTexture && mat.alphaTest>0 && mat.userData.wind)leafShadow=true;};
 const m=new T.Matrix4(),tree=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();
 canopy.getMatrixAt(0,m);m.decompose(tree,q,s);g.chunks.update(tree.x,tree.z,1500);
 aim(tree.clone().add(new T.Vector3(8*s.x,5*s.y,10*s.z)),tree.clone().add(new T.Vector3(0,3*s.y,0)));
 leaf.alphaTest=0;leaf.needsUpdate=true;const opaque=direct();leaf.alphaTest=leafAlpha;leaf.needsUpdate=true;const alpha=diff(opaque,direct());
 canopy.onBeforeShadow=oldBefore;

 const l=g.lakes[0];g.chunks.update(l.x,l.z,1500);const lakeCenter=new T.Vector3(l.x,l.y,l.z);
 aim(lakeCenter.clone().add(new T.Vector3(150,62,150)),lakeCenter);
 const capture=g.graphics.lakeReflection, previousCaptures=capture.captures;
 for(let i=0;i<5 && capture.captures===previousCaptures;i++)capture.render();
 const lakeU=capture.uniforms,oldLake=lakeU.uWaterReflectionStrength.value;
 lakeU.uWaterReflectionStrength.value=0;const noPlanar=direct();lakeU.uWaterReflectionStrength.value=0.72;const lake=diff(noPlanar,direct());lakeU.uWaterReflectionStrength.value=oldLake;

 const cam=center.clone().add(new T.Vector3(0,30,0));
 const shadowDirection=g.sky.sunDir.clone().normalize();
 const back=new T.Vector3(-shadowDirection.x,0,-shadowDirection.z).normalize();
 aim(cam,cam.clone().addScaledVector(back,100));
 const blockerMat=new T.MeshStandardMaterial({color:0x444444});g.shadows.attach(blockerMat);
 const blocker=new T.Mesh(new T.BoxGeometry(30,30,30),blockerMat);blocker.position.copy(cam).addScaledVector(shadowDirection,45);blocker.castShadow=true;g.scene.add(blocker);
 u.uVolumeStrength.value=0;u.uVolumeShadowStrength.value=1;const noVolume=post();
 u.uVolumeStrength.value=0.65;const volume=diff(noVolume,post());
 u.uVolumeShadowStrength.value=0;const unshadowed=post();u.uVolumeShadowStrength.value=1;const volumeShadow=diff(unshadowed,post());
 const volumeMapCount=u.uVolumeShadowCount.value;
 g.scene.remove(blocker);blocker.geometry.dispose();blockerMat.dispose();

 g.sky.dome.visible=false;u.uVolumeStrength.value=0;
 const lampMat=g.assembly.materials.tailMat, oldEmission=lampMat.emissiveIntensity;
 const lamp=new T.Mesh(new T.SphereGeometry(0.8,24,16),lampMat);lamp.position.copy(cam).addScaledVector(back,7);g.scene.add(lamp);
 aim(cam,lamp.position);
 lampMat.emissiveIntensity=0;bloom.strength=0;const dark=post();
 lampMat.emissiveIntensity=6.3;const lit=post(),emission=diff(dark,lit);
 bloom.strength=0.32;const bloomDiff=diff(lit,post());
 g.scene.remove(lamp);lamp.geometry.dispose();lampMat.emissiveIntensity=oldEmission;

 Object.entries(oldU).forEach(([k,v])=>u[k].value=v);bloom.strength=oldBloom;
 g.sky.dome.visible=original.skyVisible;g.shadows.lights.forEach((l,i)=>l.shadow.radius=original.radii[i]);
 g.renderer.shadowMap.autoUpdate=original.shadow;g.camera.position.copy(original.pos);g.camera.quaternion.copy(original.quat);
 g.chunks.update(g.car.x,g.car.z,1500);g.sky.follow(g.camera.position);g.water.update(0,g.camera.position);
 return {pcss,gtao,planeAo,baseline,planeMid,contactMid,aoDark,aoBright,displacement,rockShadow,alpha,leafShadow,lake,lakeCaptures:capture.captures,volume,volumeShadow,volumeMapCount,emission,bloom:bloomDiff,gl:gl.getError()};
}
