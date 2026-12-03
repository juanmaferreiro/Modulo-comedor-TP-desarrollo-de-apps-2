// Exclusion mutua por clave dentro del proceso: las tareas con la misma clave corren de a una
// y en orden de llegada; las de claves distintas no se esperan entre si.
// Alcanza porque la API corre en una sola instancia (SQLite en un volumen de Railway no se
// comparte entre replicas). Con varias instancias haria falta un lock en la base.
const tails = new Map<string, Promise<unknown>>();

export async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  const tail = run.catch(() => undefined);
  tails.set(key, tail);

  try {
    return await run;
  } finally {
    // Si nadie se encolo detras, se libera la clave.
    if (tails.get(key) === tail) tails.delete(key);
  }
}
