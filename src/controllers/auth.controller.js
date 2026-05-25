
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { query, transaction } = require('../config/db');

function publicUser(usuario) {
  if (!usuario) return null;
  const { password, ...safe } = usuario;
  return safe;
}

async function passwordMatches(inputPassword, storedPassword) {
  if (!storedPassword) return false;
  if (storedPassword.startsWith('$2a$') || storedPassword.startsWith('$2b$') || storedPassword.startsWith('$2y$')) {
    return bcrypt.compare(inputPassword, storedPassword);
  }
  return inputPassword === storedPassword;
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body;

    const usuarios = await query(
      `SELECT u.*, r.nombre AS rol
       FROM usuarios u
       INNER JOIN roles r ON r.id = u.rol_id
       WHERE u.email = ? AND u.estado = 1
       LIMIT 1`,
      [email]
    );

    if (!usuarios.length) return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });

    const usuario = usuarios[0];
    const ok = await passwordMatches(password, usuario.password);
    if (!ok) return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });

    const token = jwt.sign(
      { id: usuario.id, email: usuario.email, rol_id: usuario.rol_id },
      process.env.JWT_SECRET || 'partgo_secret_dev',
      { expiresIn: '8h' }
    );

    res.json({ token, usuario: publicUser(usuario) });
  } catch (error) { next(error); }
}

async function register(req, res, next) {
  try {
    const { nombre, email, password, telefono, documento, direccion } = req.body;
    if (!nombre || !email || !password) return res.status(400).json({ error: 'Nombre, correo y contraseña son obligatorios.' });

    const existe = await query('SELECT id FROM usuarios WHERE email = ? LIMIT 1', [email]);
    if (existe.length) return res.status(400).json({ error: 'Ya existe un usuario con ese correo.' });

    const hash = await bcrypt.hash(password, 10);

    const result = await transaction(async (conn) => {
      const [usuarioResult] = await conn.query(
        `INSERT INTO usuarios(nombre, email, password, rol_id, estado) VALUES (?, ?, ?, 3, 1)`,
        [nombre, email, hash]
      );
      const [clienteResult] = await conn.query(
        `INSERT INTO clientes(usuario_id, nombre, documento, telefono, email, direccion, estado) VALUES (?, ?, ?, ?, ?, ?, 1)`,
        [usuarioResult.insertId, nombre, documento || '', telefono || '', email, direccion || '']
      );
      await conn.query(
        `INSERT INTO notificaciones(tipo, titulo, mensaje, usuario_id, leido)
         VALUES ('CLIENTE', 'Nuevo cliente registrado', ?, ?, 0)`,
        [`El cliente ${nombre} creó una cuenta en la tienda.`, usuarioResult.insertId]
      );
      return { usuario_id: usuarioResult.insertId, cliente_id: clienteResult.insertId };
    });

    const usuarios = await query(
      `SELECT u.*, r.nombre AS rol FROM usuarios u INNER JOIN roles r ON r.id = u.rol_id WHERE u.id = ?`,
      [result.usuario_id]
    );
    res.status(201).json({ message: 'Cuenta cliente creada correctamente.', usuario: publicUser(usuarios[0]) });
  } catch (error) { next(error); }
}

async function recuperarPassword(req, res, next) {
  try {
    const { email, nuevaPassword } = req.body;
    if (!email) return res.status(400).json({ error: 'Correo obligatorio.' });

    const usuarios = await query('SELECT id FROM usuarios WHERE email = ? LIMIT 1', [email]);
    if (!usuarios.length) return res.status(404).json({ error: 'No existe un usuario con ese correo.' });

    const passwordFinal = nuevaPassword || '123456';
    const hash = await bcrypt.hash(passwordFinal, 10);
    await query('UPDATE usuarios SET password = ? WHERE id = ?', [hash, usuarios[0].id]);

    await query(
      `INSERT INTO auditoria(usuario_id, accion, tabla_afectada, registro_id, descripcion)
       VALUES (?, 'RECUPERAR_PASSWORD', 'usuarios', ?, ?)`,
      [usuarios[0].id, usuarios[0].id, `Recuperación de contraseña para ${email}`]
    ).catch(() => null);

    res.json({ ok: true, message: 'Contraseña actualizada correctamente.', password_temporal: nuevaPassword ? undefined : '123456' });
  } catch (error) { next(error); }
}

async function actualizarPerfil(req, res, next) {
  try {
    const { nombre, email, telefono, direccion } = req.body;
    if (!nombre || !email) return res.status(400).json({ error: 'Nombre y correo son obligatorios.' });

    await query('UPDATE usuarios SET nombre = ?, email = ? WHERE id = ?', [nombre, email, req.user.id]);
    await query(
      `UPDATE clientes SET nombre = ?, email = ?, telefono = ?, direccion = ?
       WHERE usuario_id = ?`,
      [nombre, email, telefono || '', direccion || '', req.user.id]
    ).catch(() => null);

    const usuarios = await query(
      `SELECT u.*, r.nombre AS rol FROM usuarios u INNER JOIN roles r ON r.id = u.rol_id WHERE u.id = ?`,
      [req.user.id]
    );

    res.json({ ok: true, usuario: publicUser(usuarios[0]) });
  } catch (error) { next(error); }
}

async function me(req, res, next) {
  try {
    const usuarios = await query(
      `SELECT u.*, r.nombre AS rol FROM usuarios u INNER JOIN roles r ON r.id = u.rol_id WHERE u.id = ?`,
      [req.user.id]
    );
    if (!usuarios.length) return res.status(404).json({ error: 'Usuario no encontrado.' });
    res.json(publicUser(usuarios[0]));
  } catch (error) { next(error); }
}

module.exports = { login, register, me, recuperarPassword, actualizarPerfil };
