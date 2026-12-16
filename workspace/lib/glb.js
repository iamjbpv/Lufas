// Reads a GLB file (binary glTF 2) into a THREE.Group. Served as /lib/glb.js.
// Adds only THREE.readGLB(base64), which returns a promise.
(() => {
  'use strict';
  const NUMBERS = { 5120: [1, 'getInt8', 127], 5121: [1, 'getUint8', 255], 5122: [2, 'getInt16', 32767], 5123: [2, 'getUint16', 65535], 5125: [4, 'getUint32', 1], 5126: [4, 'getFloat32', 1] };
  const ITEMS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const WRAPS = { 33071: 'ClampToEdgeWrapping', 33648: 'MirroredRepeatWrapping' };
  const PACKED = /^(KHR_draco_mesh_compression|EXT_meshopt_compression|KHR_texture_basisu)$/;

  function bytesOf(base64) {
    const text = atob(base64.replace(/\s+/g, ''));
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes;
  }

  // Splits the file into its description (JSON) and its numbers and pictures (BIN).
  function split(bytes) {
    const view = new DataView(bytes.buffer);
    if (bytes.length < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('It is not a GLB file.');
    if (view.getUint32(4, true) !== 2) throw new Error('It uses an old version of the format.');
    let json = null, bin = new Uint8Array(0);
    for (let at = 12; at + 8 <= bytes.length;) {
      const length = view.getUint32(at, true), type = view.getUint32(at + 4, true);
      const part = bytes.subarray(at + 8, at + 8 + length);
      if (part.length < length) throw new Error('The file is incomplete.');
      if (type === 0x4e4f534a && !json) json = JSON.parse(new TextDecoder().decode(part));
      if (type === 0x004e4942) bin = part;
      at += 8 + length;
    }
    if (!json) throw new Error('The file has no description part.');
    if ((json.extensionsRequired || []).some(name => PACKED.test(name))) throw new Error('This 3D file is packed in a way this app cannot read.');
    return { json, bin };
  }

  // Copies count x size numbers out of a buffer view.
  function readNumbers(file, source, type, count, size, Output, normalized) {
    const out = new Output(count * size);
    if (source.bufferView === undefined) return out;
    const area = file.json.bufferViews[source.bufferView];
    const [width, get, full] = NUMBERS[type];
    const view = new DataView(file.bin.buffer, file.bin.byteOffset + (area.byteOffset || 0), area.byteLength);
    const step = area.byteStride || width * size;
    const start = source.byteOffset || 0;
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < size; j++) {
        const value = view[get](start + i * step + j * width, true);
        out[i * size + j] = normalized ? Math.max(value / full, -1) : value;
      }
    }
    return out;
  }

  function readAccessor(file, index, Output = Float32Array) {
    const a = file.json.accessors[index];
    const size = ITEMS[a.type];
    const out = readNumbers(file, a, a.componentType, a.count, size, Output, a.normalized);
    if (a.sparse) {
      // A short list of places whose numbers are replaced.
      const { count, indices, values } = a.sparse;
      const places = readNumbers(file, indices, indices.componentType, count, 1, Uint32Array);
      const fresh = readNumbers(file, values, a.componentType, count, size, Output, a.normalized);
      places.forEach((place, i) => out.set(fresh.subarray(i * size, (i + 1) * size), place * size));
    }
    return { numbers: out, size };
  }

  async function readPicture(file, image) {
    let bytes, type = image.mimeType;
    if (image.bufferView !== undefined) {
      const area = file.json.bufferViews[image.bufferView];
      bytes = file.bin.subarray(area.byteOffset || 0, (area.byteOffset || 0) + area.byteLength);
    } else {
      const match = /^data:([^;,]+);base64,(.*)$/s.exec(image.uri || '');
      if (!match) return null; // pictures outside the file cannot be loaded here
      type = match[1];
      bytes = bytesOf(match[2]);
    }
    return createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  }

  function makeMaterials(T, file) {
    const { json } = file;
    const pictures = new Map(), textures = new Map();

    function texture(info, isColour) {
      if (!info) return Promise.resolve(null);
      const key = `${info.index} ${isColour}`;
      if (!textures.has(key)) textures.set(key, (async () => {
        const raw = json.textures[info.index];
        const at = raw.extensions?.EXT_texture_webp?.source ?? raw.source;
        if (at === undefined) return null;
        if (!pictures.has(at)) pictures.set(at, readPicture(file, json.images[at]));
        const picture = await pictures.get(at);
        if (!picture) return null;
        const made = new T.Texture(picture);
        const sampler = json.samplers?.[raw.sampler] || {};
        made.flipY = false;
        made.wrapS = T[WRAPS[sampler.wrapS] || 'RepeatWrapping'];
        made.wrapT = T[WRAPS[sampler.wrapT] || 'RepeatWrapping'];
        made.anisotropy = 4;
        if (isColour) made.colorSpace = T.SRGBColorSpace;
        made.needsUpdate = true;
        return made;
      })());
      return textures.get(key);
    }

    return Promise.all((json.materials || []).map(async raw => {
      const pbr = raw.pbrMetallicRoughness || {};
      const [map, metal, normal, glow] = await Promise.all([
        texture(pbr.baseColorTexture, true), texture(pbr.metallicRoughnessTexture, false),
        texture(raw.normalTexture, false), texture(raw.emissiveTexture, true),
      ]);
      const base = pbr.baseColorFactor || [1, 1, 1, 1];
      const made = new T.MeshStandardMaterial({
        name: raw.name || '',
        color: new T.Color(base[0], base[1], base[2]),
        // The file standard says 1 when nothing is given, but then plain files look black.
        metalness: pbr.metallicFactor ?? (metal ? 1 : 0),
        roughness: pbr.roughnessFactor ?? 1,
        map, metalnessMap: metal, roughnessMap: metal, normalMap: normal, emissiveMap: glow,
        emissive: new T.Color(...(raw.emissiveFactor || [0, 0, 0])),
        emissiveIntensity: raw.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1,
        side: raw.doubleSided ? T.DoubleSide : T.FrontSide,
      });
      if (normal) made.normalScale.setScalar(raw.normalTexture.scale ?? 1);
      if (raw.alphaMode === 'BLEND') Object.assign(made, { transparent: true, opacity: base[3] ?? 1, depthWrite: false });
      if (raw.alphaMode === 'MASK') made.alphaTest = raw.alphaCutoff ?? 0.5;
      return made;
    }));
  }

  function makeMesh(T, file, raw, materials) {
    const group = new T.Group();
    for (const piece of raw.primitives) {
      if ((piece.mode ?? 4) !== 4 || piece.attributes.POSITION === undefined) continue; // points and lines
      const geometry = new T.BufferGeometry();
      const names = { POSITION: 'position', NORMAL: 'normal', TEXCOORD_0: 'uv', COLOR_0: 'color' };
      for (const [from, to] of Object.entries(names)) {
        if (piece.attributes[from] === undefined) continue;
        const { numbers, size } = readAccessor(file, piece.attributes[from]);
        geometry.setAttribute(to, new T.BufferAttribute(numbers, size));
      }
      if (piece.indices !== undefined) geometry.setIndex(new T.BufferAttribute(readAccessor(file, piece.indices, Uint32Array).numbers, 1));
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      let material = materials[piece.material] || new T.MeshStandardMaterial({ roughness: 1, metalness: 0 });
      if (geometry.attributes.color) {
        material = material.clone();
        material.vertexColors = true;
      }
      const mesh = new T.Mesh(geometry, material);
      mesh.name = raw.name || '';
      group.add(mesh);
    }
    return group;
  }

  function makeNode(T, file, index, materials, above) {
    const raw = file.json.nodes[index];
    if (!raw || above.includes(index)) throw new Error('Its parts are not linked correctly.');
    const group = raw.mesh === undefined ? new T.Group() : makeMesh(T, file, file.json.meshes[raw.mesh], materials);
    group.name = raw.name || '';
    if (raw.matrix) new T.Matrix4().fromArray(raw.matrix).decompose(group.position, group.quaternion, group.scale);
    if (raw.translation) group.position.fromArray(raw.translation);
    if (raw.rotation) group.quaternion.fromArray(raw.rotation);
    if (raw.scale) group.scale.fromArray(raw.scale);
    for (const child of raw.children || []) group.add(makeNode(T, file, child, materials, [...above, index]));
    return group;
  }

  THREE.readGLB = async base64 => {
    const T = THREE;
    const file = split(bytesOf(base64));
    const { json } = file;
    const materials = await makeMaterials(T, file);
    const inside = new Set((json.nodes || []).flatMap(node => node.children || []));
    const roots = json.scenes?.[json.scene || 0]?.nodes || (json.nodes || []).map((_, i) => i).filter(i => !inside.has(i));
    const model = new T.Group();
    for (const index of roots) model.add(makeNode(T, file, index, materials, []));
    return model;
  };
})();
