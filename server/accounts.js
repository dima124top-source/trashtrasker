const trust = require('./trust');
const {randomInt} = require('node:crypto');
const { randomBytes, createHash, timingSafeEqual, scrypt } = require('node:crypto');
const derive = require('node:util').promisify(scrypt);
const digest = token => createHash('sha256').update(token).digest('hex');

const derivePassword = (password,salt) => derive(password,salt,64,{N:32768,r:8,p:3,maxmem:67108864});

module.exports = function accounts(app, db, mailer = require('./mail'), transaction) {
  function lookup(email) {
    const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    if (user) user.sessions = JSON.parse(user.sessions);
    return user;
  }
  function save(user) {
    db.prepare(`INSERT INTO users(email,salt,hash,sessions,registered,seen,uid) VALUES(?,?,?,?,?,?,lower(hex(randomblob(16))))
      ON CONFLICT(email) DO UPDATE SET sessions=excluded.sessions,seen=excluded.seen`)
      .run(user.email,user.salt,user.hash,JSON.stringify(user.sessions),Date.now(),Date.now());
  }
  function session(req) {
    const header = req.headers.authorization || '';
    if (!/^Bearer tt_[a-f0-9]{64}$/.test(header)) return;
    const hash = digest(header.slice(7));
    const row = db.prepare(`SELECT email FROM users, json_each(users.sessions) s
      WHERE json_extract(s.value,'$.hash')=? AND json_extract(s.value,'$.until')>?`).get(hash,Date.now());
    if (!row) return;
    const user = lookup(row.email);
    const now = Date.now();
    if (user.blocked===-1 || user.blocked>now) return;
    if (!user.seen || user.seen<now-60000)
      db.prepare('UPDATE users SET seen=? WHERE email=?').run(now,user.email);
    return user;
  }

  // The private SSH tunnel shares a single loopback address.
  let attempts = [], busy = 0;
  for (const action of ['register', 'login']) {
    app.post('/api/auth/' + action, async (req, res) => {
      const {email: raw, password} = req.body || {};
      const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) ||
          typeof password !== 'string' || password.length < 10 || password.length > 128 ||
          !password.trim()) return res.sendStatus(400);
      attempts = attempts.filter(t => t > Date.now() - 60000);
      if (attempts.length >= 30 || busy >= 2) return res.sendStatus(429);
      attempts.push(Date.now());
      busy++;
      try {
        const find = () => lookup(email);
        const salt = find()?.salt ?? randomBytes(16).toString('hex');
        const hash = await derivePassword(password,salt);
        const existing = find();
        if (action === 'register') {
          if (existing) return res.sendStatus(409);
        } else if (!existing || !timingSafeEqual(hash, Buffer.from(existing.hash, 'hex'))) {
          return res.sendStatus(401);
        }
        if (existing && (existing.blocked===-1 || existing.blocked>Date.now())) return res.sendStatus(403);
        const token = 'tt_' + randomBytes(32).toString('hex');
        const sessions = (existing?.sessions || []).filter(s => s.until > Date.now()).slice(-4);
        sessions.push({hash: digest(token), until: Date.now() + 30 * 86400000});
        save({email, salt, hash: hash.toString('hex'), sessions});
        res.json({email, token, role:existing?.role ?? 'resident'});
      } finally { busy--; }
    });
  }
  app.get('/api/auth/me', (req, res) => {
    const user = session(req);
    if (!user) return res.sendStatus(401);
    res.json({email: user.email, role:user.role});
  });
  app.post('/api/auth/logout', (req, res) => {
    const user = session(req);
    if (user) save({...user, sessions: user.sessions.filter(s =>
      s.hash !== digest(req.headers.authorization.slice(7)))});
    res.sendStatus(204);
  });
  app.get('/api/profile', (req,res) => {
    const user = session(req);
    if (!user) return res.sendStatus(401);
    const before = Number(req.query.before ?? Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(before)) return res.sendStatus(400);
    const stats = db.prepare('SELECT count(*) total, coalesce(sum(score),0) rating FROM reports WHERE email=?').get(user.email);
    const history = db.prepare('SELECT id,site,beforeCount,afterCount,time,score,verdict FROM reports WHERE email=? AND id<? ORDER BY id DESC LIMIT 21').all(user.email,before);
    const events = db.prepare('SELECT time,reason,delta,site FROM trust_events WHERE email=? ORDER BY id DESC LIMIT 10').all(user.email);
    res.json({role:user.role,trust:user.trust,trustWeight:trust.weight(user.trust),events,name:user.name,avatar:user.avatar,verified:!!user.verified,...stats,more:history.length>20,history:history.slice(0,20)});
  });
  app.post('/api/profile', (req,res) => {
    const user = session(req);
    if (!user) return res.sendStatus(401);
    const {name,avatar} = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.length>40 || /[\x00-\x1f]/.test(name) ||
        !Number.isInteger(avatar) || avatar<0 || avatar>5) return res.sendStatus(400);
    db.prepare('UPDATE users SET name=?,avatar=? WHERE email=?').run(name.trim(),avatar,user.email);
    res.sendStatus(204);
  });

  let sent = [];
  const codeKey = randomBytes(32);
  const codeDigest = (email,purpose,code) => require('node:crypto').createHmac('sha256',codeKey)
    .update(JSON.stringify([email,purpose,code])).digest('hex');
  app.post('/api/auth/code', async (req,res) => {
    const {purpose,email:raw} = req.body || {};
    if (!['verify','reset'].includes(purpose)) return res.sendStatus(400);
    const verify = purpose==='verify';
    const user = verify ? session(req) : typeof raw==='string' && lookup(raw.trim().toLowerCase());
    if (verify && !user) return res.sendStatus(401);
    if (verify && user.verified) return res.sendStatus(409);
    if (!mailer.ready()) return res.sendStatus(503);
    const now = Date.now();
    sent = sent.filter(t=>t>now-60000);
    if (sent.length>=10) return res.sendStatus(429);
    sent.push(now);
    if (!user) return res.sendStatus(204);
    if (db.prepare('SELECT 1 FROM codes WHERE email=? AND purpose=? AND expires>?').get(user.email,purpose,now+540000))
      return res.sendStatus(verify?429:204);
    const code = String(randomInt(100000,1000000));
    const hash = codeDigest(user.email,purpose,code);
    db.prepare('INSERT OR REPLACE INTO codes VALUES(?,?,?,?,5)').run(user.email,purpose,hash,now+600000);
    try { await mailer.send(user.email,purpose,code); }
    catch {
      db.prepare('DELETE FROM codes WHERE email=? AND hash=?').run(user.email,hash);
      return res.sendStatus(503);
    }
    res.sendStatus(204);
  });
  app.post('/api/auth/confirm', async (req,res) => {
    const {purpose,email:raw,code,password} = req.body || {};
    const verify = purpose==='verify';
    if ((!verify && purpose!=='reset') || typeof code!=='string' || !/^\d{6}$/.test(code)) return res.sendStatus(400);
    const email = verify ? session(req)?.email : typeof raw==='string' && raw.trim().toLowerCase();
    if (!email) return res.sendStatus(400);
    const row = db.prepare('SELECT * FROM codes WHERE email=? AND purpose=? AND tries>0 AND expires>?').get(email,purpose,Date.now());
    if (!row || row.hash!==codeDigest(email,purpose,code)) {
      db.prepare('UPDATE codes SET tries=tries-1 WHERE email=? AND purpose=? AND tries>0').run(email,purpose);
      return res.sendStatus(400);
    }
    if (!verify && (typeof password!=='string' || password.length<10 || password.length>128 || !password.trim()))
      return res.sendStatus(400);
    db.prepare('DELETE FROM codes WHERE email=? AND purpose=?').run(email,purpose);
    function verified() {
      if (db.prepare('UPDATE users SET verified=1 WHERE email=? AND verified=0').run(email).changes)
        trust.adjust(db,email,'verified',3);
    }
    if (verify) transaction(verified);
    else {
      const salt = randomBytes(16).toString('hex');
      const hash = await derivePassword(password,salt);
      transaction(()=>{
        verified();
        db.prepare("UPDATE users SET salt=?,hash=?,sessions='[]' WHERE email=?")
          .run(salt,hash.toString('hex'),email);
      });
    }
    res.sendStatus(204);
  });
  return session;
};
