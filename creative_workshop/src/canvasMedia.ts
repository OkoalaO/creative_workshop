const CANVAS_MEDIA_DATABASE = 'creative-workshop-canvas-media-v1'
const CANVAS_MEDIA_STORE = 'media'

export type CanvasMediaKind = 'image' | 'video' | 'audio'

export type CanvasMediaRecord = {
  id: string
  projectId: string
  name: string
  kind: CanvasMediaKind
  mimeType: string
  blob: Blob
  createdAt: string
}

export function getCanvasMediaKind(file: Pick<File, 'type'>): CanvasMediaKind | null {
  if (file.type.startsWith('image/')) return 'image'
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return null
}

export function createCanvasMediaId(projectId: string, now = Date.now()) {
  return `${projectId}-media-${now}-${Math.random().toString(36).slice(2, 8)}`
}

export async function saveCanvasMedia(
  projectId: string,
  file: File,
  existingId?: string,
): Promise<CanvasMediaRecord> {
  const kind = getCanvasMediaKind(file)
  if (!kind) throw new Error('UNSUPPORTED_MEDIA')
  const record: CanvasMediaRecord = {
    id: existingId ?? createCanvasMediaId(projectId),
    projectId,
    name: file.name,
    kind,
    mimeType: file.type,
    blob: file,
    createdAt: new Date().toISOString(),
  }
  const database = await openCanvasMediaDatabase()
  await requestToPromise(database.transaction(CANVAS_MEDIA_STORE, 'readwrite').objectStore(CANVAS_MEDIA_STORE).put(record))
  database.close()
  return record
}

export async function readCanvasMedia(projectId: string): Promise<CanvasMediaRecord[]> {
  const database = await openCanvasMediaDatabase()
  const records = await requestToPromise<CanvasMediaRecord[]>(
    database.transaction(CANVAS_MEDIA_STORE, 'readonly').objectStore(CANVAS_MEDIA_STORE).getAll(),
  )
  database.close()
  return records.filter((record) => record.projectId === projectId)
}

export async function deleteCanvasMedia(id: string) {
  const database = await openCanvasMediaDatabase()
  await requestToPromise(
    database.transaction(CANVAS_MEDIA_STORE, 'readwrite').objectStore(CANVAS_MEDIA_STORE).delete(id),
  )
  database.close()
}

export async function deleteProjectCanvasMedia(projectId: string) {
  const records = await readCanvasMedia(projectId)
  if (!records.length) return
  const database = await openCanvasMediaDatabase()
  const store = database.transaction(CANVAS_MEDIA_STORE, 'readwrite').objectStore(CANVAS_MEDIA_STORE)
  await Promise.all(records.map((record) => requestToPromise(store.delete(record.id))))
  database.close()
}

function openCanvasMediaDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(CANVAS_MEDIA_DATABASE, 1)
    request.addEventListener('upgradeneeded', () => {
      const database = request.result
      if (!database.objectStoreNames.contains(CANVAS_MEDIA_STORE)) {
        database.createObjectStore(CANVAS_MEDIA_STORE, { keyPath: 'id' })
      }
    })
    request.addEventListener('success', () => resolve(request.result))
    request.addEventListener('error', () => reject(request.error ?? new Error('MEDIA_DATABASE_ERROR')))
  })
}

function requestToPromise<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result))
    request.addEventListener('error', () => reject(request.error ?? new Error('MEDIA_DATABASE_ERROR')))
  })
}
