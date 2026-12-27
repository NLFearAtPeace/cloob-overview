// Loads the Stadium car model once per file and shares it between pages.
// Everything it needs is fetched at the same time, not one after another.
const loads = new Map();

export function loadCarModel(url = 'models/stadium-car.glb') {
  if (!loads.has(url)) {
    const job = (async () => {
      const [THREE, { GLTFLoader }, { MeshoptDecoder }, bytes] = await Promise.all([
        import('three'),
        import('./vendor/three/examples/jsm/loaders/GLTFLoader.js'),
        import('./vendor/three/examples/jsm/libs/meshopt_decoder.module.js'),
        fetch(url).then((r) => { if (!r.ok) throw new Error(`car model: HTTP ${r.status}`); return r.arrayBuffer(); }),
      ]);
      const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
      return { THREE, model: gltf.scene };
    })();
    job.catch(() => loads.delete(url)); // let the next visit try again
    loads.set(url, job);
  }
  return loads.get(url);
}
