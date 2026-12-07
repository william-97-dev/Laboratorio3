const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function sqliteStore(dir) {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(resolve(dir, 'taskflow.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE, passwordHash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, priority TEXT NOT NULL, status TEXT NOT NULL, dueDate TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS task_owner ON tasks(owner);
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);`);
  const stmt = sql => db.prepare(sql);
  return {
    async createUser(u) { try { stmt('INSERT INTO users VALUES (?,?,?,?)').run(u.id,u.username,u.email,u.passwordHash); } catch(e) { if (/UNIQUE constraint/.test(e.message)) return false; throw e; } return true; },
    async userByEmail(email) { return stmt('SELECT * FROM users WHERE email=?').get(email); },
    async userById(id) { return stmt('SELECT * FROM users WHERE id=?').get(id); },
    async createSession(s) { stmt('DELETE FROM sessions WHERE expires<=?').run(Date.now()); stmt('INSERT INTO sessions VALUES (?,?,?)').run(s.id,s.owner,s.expires); },
    async session(id) { return stmt('SELECT * FROM sessions WHERE id=? AND expires>?').get(id,Date.now()); },
    async deleteSession(id) { stmt('DELETE FROM sessions WHERE id=?').run(id); },
    async list(owner) { return stmt('SELECT * FROM tasks WHERE owner=? ORDER BY updatedAt DESC').all(owner); },
    async get(owner,id) { return stmt('SELECT * FROM tasks WHERE owner=? AND id=?').get(owner,id); },
    async create(t) { stmt('INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?)').run(t.id,t.owner,t.title,t.description,t.category,t.priority,t.status,t.dueDate,t.createdAt,t.updatedAt); return t; },
    async update(owner,id,t) { const result=stmt('UPDATE tasks SET title=?,description=?,category=?,priority=?,status=?,dueDate=?,updatedAt=? WHERE owner=? AND id=?').run(t.title,t.description,t.category,t.priority,t.status,t.dueDate,t.updatedAt,owner,id); return result.changes ? this.get(owner,id) : null; },
    async remove(owner,id) { return !!stmt('DELETE FROM tasks WHERE owner=? AND id=?').run(owner,id).changes; },
    async close() { db.close(); }
  };
}

async function mongoStore(uri, name) {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const db=client.db(name), users=db.collection('users'), sessions=db.collection('sessions'), tasks=db.collection('tasks');
  await Promise.all([users.createIndex({email:1},{unique:true}),users.createIndex({username:1},{unique:true}),sessions.createIndex({expiresAt:1},{expireAfterSeconds:0}),tasks.createIndex({owner:1,updatedAt:-1})]);
  const clean = doc => { if (!doc) return null; const {_id,...rest}=doc; return {id:_id,...rest}; };
  return {
    async createUser({id,...u}) { try { await users.insertOne({_id:id,...u}); return true; } catch(e) { if(e.code===11000)return false; throw e; } },
    async userByEmail(email) { return clean(await users.findOne({email})); },
    async userById(id) { return clean(await users.findOne({_id:id})); },
    async createSession({id,owner,expires}) { await sessions.insertOne({_id:id,owner,expires,expiresAt:new Date(expires)}); },
    async session(id) { return clean(await sessions.findOne({_id:id,expires:{$gt:Date.now()}})); },
    async deleteSession(id) { await sessions.deleteOne({_id:id}); },
    async list(owner) { return (await tasks.find({owner}).sort({updatedAt:-1}).toArray()).map(clean); },
    async get(owner,id) { return clean(await tasks.findOne({_id:id,owner})); },
    async create({id,...t}) { await tasks.insertOne({_id:id,...t}); return {id,...t}; },
    async update(owner,id,t) { return clean(await tasks.findOneAndUpdate({_id:id,owner},{$set:t},{returnDocument:'after'})); },
    async remove(owner,id) { return !!(await tasks.deleteOne({_id:id,owner})).deletedCount; },
    async close() { await client.close(); }
  };
}

async function openStore({dir, mongoUri, mongoDatabase='taskflow', production=false}) {
  if(mongoUri) return mongoStore(mongoUri,mongoDatabase);
  if(production) throw new Error('Configura MONGODB_URI para conservar datos en producción.');
  return sqliteStore(dir);
}
module.exports={openStore};
