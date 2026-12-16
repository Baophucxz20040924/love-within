'use strict';
// A tiny in-memory stand-in for the Mongoose model calls slot.service.ts makes. Supports the filter operators and
// update operators the service uses, dotted paths, unique indexes (including a partial one) and `select` for the
// hidden server seed. Good enough to exercise the money path without a database.
const { Types } = require('mongoose');

/** structuredClone would turn ObjectIds into plain objects; keep them (they are immutable) and copy the rest. */
function cloneDeep(value) {
  if (value == null || typeof value !== 'object') return value;
  if (value instanceof Types.ObjectId) return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(cloneDeep);
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = cloneDeep(item);
  return out;
}

function get(doc, path) {
  return path.split('.').reduce((value, key) => (value == null ? undefined : value[key]), doc);
}
function set(doc, path, value) {
  const keys = path.split('.');
  let target = doc;
  for (const key of keys.slice(0, -1)) {
    if (target[key] == null || typeof target[key] !== 'object') target[key] = {};
    target = target[key];
  }
  target[keys[keys.length - 1]] = value;
}
const same = (a, b) => {
  if (a == null || b == null) return a == null && b == null;
  if (a instanceof Date || b instanceof Date) return new Date(a).getTime() === new Date(b).getTime();
  return String(a) === String(b);
};
function matches(doc, filter) {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') { if (!expected.some(f => matches(doc, f))) return false; continue; }
    const actual = get(doc, key);
    if (expected !== null && typeof expected === 'object' && !(expected instanceof Types.ObjectId) && !(expected instanceof Date) && !Array.isArray(expected)) {
      for (const [op, value] of Object.entries(expected)) {
        if (op === '$ne') { if (same(actual, value)) return false; }
        else if (op === '$gte') { if (!(actual >= value)) return false; }
        else if (op === '$gt') { if (!(actual > value)) return false; }
        else if (op === '$lt') { if (!(actual < value)) return false; }
        else if (op === '$lte') { if (!(actual <= value)) return false; }
        else if (op === '$exists') { if ((actual !== undefined) !== value) return false; }
        else if (op === '$in') { if (!value.some(v => same(actual, v))) return false; }
        else throw new Error(`fake db: unsupported operator ${op}`);
      }
    } else if (!same(actual, expected)) return false;
  }
  return true;
}
function applyUpdate(doc, update) {
  for (const [op, fields] of Object.entries(update)) {
    if (op === '$set') for (const [path, value] of Object.entries(fields)) set(doc, path, cloneDeep(value));
    else if (op === '$inc') for (const [path, value] of Object.entries(fields)) set(doc, path, (get(doc, path) ?? 0) + value);
    else if (op === '$unset') for (const path of Object.keys(fields)) set(doc, path, undefined);
    else throw new Error(`fake db: unsupported update ${op}`);
  }
}

/**
 * `options.unique`: array of { fields: [...], partial?: filter }. `options.hidden`: fields omitted unless selected
 * with '+field'. `options.timestamps`: adds createdAt on create. `hooks.beforeWrite` runs before every mutation so a
 * test can interleave a concurrent write (crash and race simulations).
 */
function fakeModel(name, options = {}) {
  const rows = [];
  const hidden = options.hidden ?? [];
  const hooks = { beforeWrite: null };
  const clone = (doc, selected) => {
    if (!doc) return null;
    const copy = cloneDeep(doc);
    for (const field of hidden) if (!selected.has(`+${field}`)) delete copy[field];
    for (const field of selected) if (field.startsWith('-')) delete copy[field.slice(1)];
    return copy;
  };
  function assertUnique(candidate, ignore) {
    for (const index of options.unique ?? []) {
      if (index.partial && !matches(candidate, index.partial)) continue;
      for (const row of rows) {
        if (row === ignore) continue;
        if (index.partial && !matches(row, index.partial)) continue;
        if (index.fields.every(field => same(get(row, field), get(candidate, field)))) {
          const error = new Error(`E11000 duplicate key ${name} ${index.fields.join(',')}`);
          error.code = 11000;
          throw error;
        }
      }
    }
  }
  function query(filter, mode) {
    const state = { sort: null, limit: Infinity, selected: new Set() };
    const run = () => {
      let found = rows.filter(row => matches(row, filter));
      if (state.sort) {
        const entries = Object.entries(state.sort);
        found.sort((a, b) => {
          for (const [key, direction] of entries) {
            const x = get(a, key), y = get(b, key);
            if (x < y) return -direction;
            if (x > y) return direction;
          }
          return 0;
        });
      }
      found = found.slice(0, state.limit);
      if (mode === 'one') return clone(found[0], state.selected);
      return found.map(row => clone(row, state.selected));
    };
    const chain = {
      select(spec) { for (const part of String(spec).split(/\s+/)) if (part) state.selected.add(part); return chain; },
      sort(spec) { state.sort = spec; return chain; },
      limit(n) { state.limit = n; return chain; },
      lean() { return chain; },
      orFail() { return { exec: async () => { const r = run(); if (!r) throw new Error('not found'); return r; } }; },
      exec: async () => run(),
      then(resolve, reject) { return chain.exec().then(resolve, reject); },
    };
    return chain;
  }
  const model = {
    rows,
    hooks,
    async create(data) {
      await hooks.beforeWrite?.('create', name);
      const doc = cloneDeep(data);
      doc._id = doc._id ?? new Types.ObjectId();
      if (options.timestamps) doc.createdAt = new Date();
      assertUnique(doc, null);
      rows.push(doc);
      return cloneDeep(doc);
    },
    findOne(filter) { return query(filter, 'one'); },
    findById(id) { return query({ _id: id }, 'one'); },
    find(filter) { return query(filter, 'many'); },
    exists(filter) { return { exec: async () => rows.find(row => matches(row, filter)) ? { _id: 1 } : null, then(resolve, reject) { return this.exec().then(resolve, reject); } }; },
    updateOne(filter, update) {
      return { exec: async () => {
        await hooks.beforeWrite?.('updateOne', name, filter, update);
        const row = rows.find(r => matches(r, filter));
        if (!row) return { matchedCount: 0, modifiedCount: 0 };
        const candidate = cloneDeep(row); applyUpdate(candidate, update); assertUnique(candidate, row);
        applyUpdate(row, update);
        return { matchedCount: 1, modifiedCount: 1 };
      } };
    },
    findOneAndUpdate(filter, update, opts = {}) {
      const state = { selected: new Set() };
      const chain = {
        select(spec) { for (const part of String(spec).split(/\s+/)) if (part) state.selected.add(part); return chain; },
        exec: async () => {
          await hooks.beforeWrite?.('findOneAndUpdate', name, filter, update);
          const row = rows.find(r => matches(r, filter));
          if (!row) return null;
          const before = clone(row, state.selected);
          applyUpdate(row, update);
          return opts.new ? clone(row, state.selected) : before;
        },
      };
      return chain;
    },
    deleteOne(filter) { return { exec: async () => { const i = rows.findIndex(r => matches(r, filter)); if (i >= 0) rows.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; } }; },
    aggregate() { return { option() { return { exec: async () => [] }; } }; },
  };
  return model;
}

module.exports = { fakeModel, matches };
