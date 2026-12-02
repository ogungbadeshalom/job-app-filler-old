/**
 * Repro for issue #4: DataStore.load() not tolerant of missing/malformed
 * answers1010 keys.
 *
 * Failures demonstrated against the REAL DataStore.ts source:
 *   1. Stored record lacking `autoIncrement` -> next add() produces NaN ids.
 *   2. Non-array `store` value -> `new Map(store)` throws, killing load().
 *
 * Run: node verify-datastore-load.js
 */
import { createRequire as _createRequire } from 'module'
const require = _createRequire(import.meta.url)
const ts = require('typescript')
const fs = require('fs')
const path = require('path')

// --- Transpile the real DataStore.ts to CommonJS in-memory --------------
const srcPath = path.join(
  import.meta.dirname,
  'src',
  'contentScript',
  'utils',
  'storage',
  'DataStore.ts'
)
const typesPath = path.join(import.meta.dirname, 'src', 'contentScript', 'utils', 'storage', 'DataStoreTypes.ts')
const sharedTypesPath = path.join(import.meta.dirname, 'src', 'shared', 'utils', 'types.ts')

const js = ts.transpileModule(fs.readFileSync(srcPath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: 'ES2020' },
}).outputText

// Stub the type-only imports
const stubTypes = `
exports.NewAnswer = {};
exports.SavedAnswer = {};
`
const stubShared = `
exports.Answer = {};
exports.FieldPath = {};
`

const moduleCache = {}
function loadModule(code, filename, stubs) {
  const m = { exports: {} }
  const req = (name) => {
    if (name === './DataStoreTypes') return stubTypes
    if (name === '@src/shared/utils/types') return stubShared
    if (name === 'elasticlunr') {
      // minimal elasticlunr stub: index with addField/addDoc/search
      const factory = function () {
        const index = {
          docs: [],
          addField: () => index,
          addDoc: (doc) => {
            index.docs.push(doc)
            return doc
          },
          removeDoc: (doc) => {
            index.docs = index.docs.filter(
              (d) => !(d.id === doc.id && d.fieldName === doc.fieldName)
            )
            return doc
          },
          search: () => [],
        }
        return index
      }
      factory.default = factory
      return factory
    }
    return require(name)
  }
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code)
  fn(m.exports, req, m, filename, path.dirname(filename))
  return m.exports
}

const { DataStore } = loadModule(js, srcPath)

// --- Mock chrome.storage.local ------------------------------------------
let backingStore = {}
global.chrome = {
  storage: {
    local: {
      get: async (name) => (backingStore.hasOwnProperty(name) ? { [name]: backingStore[name] } : {}),
      set: async (obj) => {
        Object.assign(backingStore, obj)
      },
    },
  },
}

function setStored(name, value) {
  backingStore = { [name]: value }
}

const results = []
function check(name, fn) {
  try {
    fn()
    results.push([name, 'PASS', ''])
  } catch (e) {
    results.push([name, 'FAIL', e.message])
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

// --- Test 1: missing autoIncrement -> NaN id ----------------------------
setStored('answers1010', {
  store: [
    [0, { fieldName: 'name', fieldType: 'text', section: 'x', answer: 'Alice', id: 0 }],
  ],
})
const ds1 = new DataStore('answers1010')
let threw1 = null
ds1.load().catch((e) => (threw1 = e))
await Promise.resolve()
check('load() with missing autoIncrement does not throw', () => {
  assert(!threw1, `load() threw: ${threw1}`)
})
const saved1 = ds1.add({ fieldName: 'email', fieldType: 'text', section: 'x', answer: 'a@b.c' })
check('add() after missing autoIncrement yields a finite numeric id', () => {
  assert(
    typeof saved1.id === 'number' && Number.isFinite(saved1.id),
    `expected finite numeric id, got: ${saved1.id}`
  )
})
check('add() id is greater than max stored id (0)', () => {
  assert(saved1.id > 0, `expected id > 0, got ${saved1.id}`)
})

// --- Test 2: non-array store -> new Map throws --------------------------
setStored('answers1010', { store: 'corrupted', autoIncrement: 5 })
const ds2 = new DataStore('answers1010')
let threw2 = null
ds2
  .load()
  .then(() => {
    check('load() with non-array store does not throw', () => {
      assert(!threw2, `load() threw: ${threw2}`)
    })
    check('load() with non-array store starts empty', () => {
      assert(ds2.store.size === 0, `expected empty store, got size ${ds2.store.size}`)
    })
    check('load() with non-array store marks loaded', () => {
      assert(ds2.loaded === true, 'expected loaded=true')
    })
    const saved2 = ds2.add({ fieldName: 'email', fieldType: 'text', section: 'x', answer: 'z@z.z' })
    check('add() works after non-array store recovery', () => {
      assert(Number.isFinite(saved2.id), `expected finite id, got ${saved2.id}`)
    })
    report()
  })
  .catch((e) => {
    threw2 = e
    check('load() with non-array store does not throw', () => {
      assert(!threw2, `load() threw: ${threw2 && threw2.message}`)
    })
    report()
  })

// --- Test 3: NaN autoIncrement also recovered ---------------------------
setStored('answers1010', {
  store: [
    [3, { fieldName: 'name', fieldType: 'text', section: 'x', answer: 'Bob', id: 3 }],
  ],
  autoIncrement: 'not-a-number',
})
const ds3 = new DataStore('answers1010')
ds3.load()
await Promise.resolve()
const saved3 = ds3.add({ fieldName: 'email', fieldType: 'text', section: 'x', answer: 'c@d.e' })
check('load() with NaN autoIncrement recovers to max stored id + 1', () => {
  assert(saved3.id === 4, `expected id 4, got ${saved3.id}`)
})

// --- Test 4: happy path unchanged ---------------------------------------
setStored('answers1010', {
  store: [
    [0, { fieldName: 'name', fieldType: 'text', section: 'x', answer: 'Alice', id: 0 }],
    [1, { fieldName: 'email', fieldType: 'text', section: 'x', answer: 'a@b.c', id: 1 }],
  ],
  autoIncrement: 2,
})
const ds4 = new DataStore('answers1010')
ds4.load()
await Promise.resolve()
check('happy path: valid store loads intact', () => {
  assert(ds4.store.size === 2, `expected 2 entries, got ${ds4.store.size}`)
  assert(ds4.autoIncrement === 2, `expected autoIncrement 2, got ${ds4.autoIncrement}`)
  assert(ds4.get(1).answer === 'a@b.c', 'record 1 not loaded correctly')
})
const saved4 = ds4.add({ fieldName: 'phone', fieldType: 'text', section: 'x', answer: '123' })
check('happy path: next add() id continues from 2', () => {
  assert(saved4.id === 2, `expected id 2, got ${saved4.id}`)
})

// --- Test 5: missing key entirely (already tolerated, must stay so) ------
backingStore = {}
const ds5 = new DataStore('answers1010')
ds5.load()
await Promise.resolve()
check('missing key entirely: store starts empty and loaded', () => {
  assert(ds5.store.size === 0 && ds5.loaded === true, 'expected empty loaded store')
})

function report() {
  console.log('\n=== verify-datastore-load.js results ===')
  let failed = 0
  for (const [name, status, msg] of results) {
    console.log(`${status}  ${name}${msg ? ` — ${msg}` : ''}`)
    if (status === 'FAIL') failed++
  }
  console.log(`\n${results.length - failed}/${results.length} passed`)
  process.exit(failed > 0 ? 1 : 0)
}
