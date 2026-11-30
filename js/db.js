// Minimal IndexedDB wrapper. Stores:
//   rides    {id, start, end, points:[[lat,lon,t,acc]], distance, duration, pieces:{key:passes}, matched}
//   segments {key, a, b, len, name}   geometry of every road piece ever ridden
//   tiles    {key, ways, fetched}     cached OSM road data per tile
//   state    {key:'active', ...}      ride currently being recorded (survives reloads)
const DB_NAME = 'ridemap';
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('rides', { keyPath: 'id' });
      db.createObjectStore('segments', { keyPath: 'key' });
      db.createObjectStore('tiles', { keyPath: 'key' });
      db.createObjectStore('state', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}

export const db = {
  get: async (s, key) => wrap((await store(s)).get(key)),
  all: async (s) => wrap((await store(s)).getAll()),
  put: async (s, val) => wrap((await store(s, 'readwrite')).put(val)),
  del: async (s, key) => wrap((await store(s, 'readwrite')).delete(key)),
  clear: async (s) => wrap((await store(s, 'readwrite')).clear()),
  async putMany(s, vals) {
    const tx = (await open()).transaction(s, 'readwrite');
    const os = tx.objectStore(s);
    for (const v of vals) os.put(v);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};
