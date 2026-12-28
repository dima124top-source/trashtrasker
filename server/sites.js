const fs = require('node:fs');

function fromRow(row) {
  if (!row) return;
  const {extra,...fields}=row;
  return {...JSON.parse(extra),...fields,missing:!!row.missing,collection_valid:!!row.collection_valid};
}

function get(db,id) {
  return fromRow(db.prepare('SELECT * FROM sites WHERE id=?').get(id));
}

function list(db) {
  // The panel can read an older isolated beta without migrating it.
  if (db.prepare('PRAGMA user_version').get().user_version<8)
    return JSON.parse(db.prepare('SELECT points FROM tracker WHERE id=1').get()?.points??'[]');
  return db.prepare('SELECT * FROM sites ORDER BY id').all().map(fromRow);
}

function insert(db,p) {
  const {id,lat,lon,total_capacity,missing=false,revision=0,cycle_id=0,last_collection_at=null,
    collection_valid=false,data_source,fuel_count,full_count=fuel_count,...extra}=p;
  if (!Number.isSafeInteger(id) || !Number.isFinite(lat) || !Number.isFinite(lon) ||
      !Number.isSafeInteger(total_capacity) || (full_count!==null && !Number.isSafeInteger(full_count)) ||
      typeof missing!=='boolean' || typeof collection_valid!=='boolean')
    throw Error('Invalid site '+id);
  db.prepare(`INSERT INTO sites(id,lat,lon,total_capacity,full_count,missing,revision,cycle_id,
    last_collection_at,collection_valid,data_source,extra) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id,lat,lon,total_capacity,full_count,+missing,revision,cycle_id,last_collection_at,
      +collection_valid,data_source??(full_count===null?'unknown':'legacy'),JSON.stringify(extra));
}

// All callers write inside the same transaction as the report or collection.
function write(db,p,action,actor,now=Date.now()) {
  if (action==='create'||action==='import') insert(db,p);
  else {
    const result=db.prepare(`UPDATE sites SET total_capacity=?,full_count=?,missing=?,revision=?,
      cycle_id=?,last_collection_at=?,collection_valid=?,data_source=? WHERE id=? AND revision=?`)
      .run(p.total_capacity,p.full_count,+p.missing,p.revision,p.cycle_id,p.last_collection_at,
        +p.collection_valid,p.data_source,p.id,p.revision-1);
    if (!result.changes) throw Object.assign(Error('Site changed'),{status:409});
  }
  db.prepare(`INSERT INTO site_history(site,revision,time,action,actor,total_capacity,full_count,
    missing,cycle_id,data_source) SELECT id,revision,?,?,?,total_capacity,full_count,missing,
    cycle_id,data_source FROM sites WHERE id=?`).run(now,action,actor,p.id);
}

function migrate(db,file) {
  const old=db.prepare('SELECT points FROM tracker WHERE id=1').get();
  const data=old?.points ?? (fs.existsSync(file)?fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''):'[]');
  const rows=JSON.parse(data);
  if (!Array.isArray(rows)) throw Error('Invalid legacy sites');
  db.exec(`
    CREATE TABLE sites(
      id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 2147483647),
      lat REAL NOT NULL CHECK(lat BETWEEN -90 AND 90),
      lon REAL NOT NULL CHECK(lon BETWEEN -180 AND 180),
      total_capacity INTEGER NOT NULL CHECK(total_capacity BETWEEN 0 AND 2147483647),
      full_count INTEGER CHECK(full_count BETWEEN 0 AND total_capacity),
      missing INTEGER NOT NULL CHECK(missing IN (0,1) AND (missing=1 OR total_capacity>0)),
      revision INTEGER NOT NULL CHECK(revision>=0),
      cycle_id INTEGER NOT NULL CHECK(cycle_id>=0),
      last_collection_at INTEGER, collection_valid INTEGER NOT NULL CHECK(collection_valid IN (0,1)),
      data_source TEXT NOT NULL, extra TEXT NOT NULL CHECK(json_valid(extra))
    ) STRICT;
    CREATE INDEX sites_location ON sites(lat,lon);
    CREATE TABLE site_history(
      site INTEGER NOT NULL REFERENCES sites(id), revision INTEGER NOT NULL,
      time INTEGER NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL,
      total_capacity INTEGER NOT NULL, full_count INTEGER, missing INTEGER NOT NULL,
      cycle_id INTEGER NOT NULL, data_source TEXT NOT NULL, PRIMARY KEY(site,revision)
    ) STRICT;
    ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'resident'
      CHECK(role IN ('resident','driver','dispatcher'));
  `);
  const now=Date.now();
  for (const p of rows) write(db,p,'import','migration',now);
  if (db.prepare('SELECT count(*) n FROM sites').get().n!==rows.length) throw Error('Incomplete site migration');
  db.exec('DROP TABLE tracker; PRAGMA user_version=8');
}

module.exports={get,list,write,migrate};
