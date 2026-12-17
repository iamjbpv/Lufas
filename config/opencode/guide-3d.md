# 3D models built with code
- Make a 3D model as an artifact. Put `<script src="/lib/three.js"></script>` before your own script. It defines `THREE`, including `THREE.OrbitControls`, `THREE.RoundedBoxGeometry` and `THREE.mergeGeometries`. Do not use `import` or web links.
- Build the model in one `THREE.Group`, then call `THREE.show(group, { background: '#e9e7e1', spin: false, onFrame: (time, step) => {} })`. It adds the camera, lights, shadows, ground, drag to turn and scroll to zoom. Never write your own camera, lights, renderer, controls or animation loop.
- Put labels and buttons in an element with `position: fixed; z-index: 1`.
- Write one function per part, such as `hull()`, `turret()`, `track(side)`. Use constants in metres for the main sizes, and place every part from them. Y is up and the front faces +Z.
  ```js
  const steel = new THREE.MeshStandardMaterial({ color: '#5b6650', roughness: 0.6, metalness: 0.4 });
  function add(parent, geometry, material, x, y, z) {
    const part = new THREE.Mesh(geometry, material); part.position.set(x, y, z); parent.add(part); return part;
  }
  const tank = new THREE.Group();
  add(tank, new THREE.RoundedBoxGeometry(3.2, 0.9, 6, 3, 0.12), steel, 0, 1.1, 0);
  THREE.show(tank);
  ```
- Before writing code, list the real object's 5 to 10 most recognisable features and its real width, height and depth. Those features must be visible from the outside. A graphics card is known by its large fans, so nothing solid may cover them.
- To make an opening, put a hole in a `THREE.Shape` and extrude it. A solid box hides everything inside it.
- Cylinders stand upright. Turn a wheel with `rotation.z = Math.PI / 2` and a forward-facing barrel with `rotation.x = Math.PI / 2`.
- Work in this order: the overall shape and real proportions, then the main parts, then small details such as bolts, hatches, vents, panel lines and lights. Shapes cut from a side outline look better than plain boxes: use `THREE.Shape` with `THREE.ExtrudeGeometry`.
- Use 3 to 5 materials with different roughness. Every part must touch another part. Both sides must match unless there is a reason.
- Run `stage.check()` in the browser tools. It lists the real size, the largest parts, loose parts and buried parts. If the size is wrong, a part is turned the wrong way.
- Check it from several sides: in the browser tools run `stage.view('front')`, then `'left'`, `'top'` and `'corner'`, and take a screenshot of each. For each one ask: would a stranger name this object from the picture? If not, it is not done. No errors in the console does not mean it looks right.
- When the user has an existing model in code, read it first and follow its parts and style.
