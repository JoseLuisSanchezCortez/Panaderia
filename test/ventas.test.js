const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: esperar } = require('node:timers/promises');

let contenedor;
let servidor;
let database;
let url;

function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function sql(sentencia) {
  return docker('exec', '-e', 'MYSQL_PWD=prueba_ventas', contenedor, 'mysql',
    '-u', 'panaderia', '-D', 'panaderia', '-N', '-B', '-e', sentencia);
}

function sqlRoot(sentencia) {
  return docker('exec', '-e', 'MYSQL_PWD=prueba_root', contenedor, 'mysql',
    '-u', 'root', '-D', 'panaderia', '-N', '-B', '-e', sentencia);
}

async function vender(productos, cliente_id = 1) {
  const respuesta = await fetch(`${url}/ventas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cliente_id, productos }),
  });
  return { estado: respuesta.status, cuerpo: await respuesta.json() };
}

async function cancelar(id) {
  const respuesta = await fetch(`${url}/ventas/${id}/cancelar`, { method: 'POST' });
  return { estado: respuesta.status, cuerpo: await respuesta.json() };
}

async function solicitarVenta(metodo, id, datos) {
  const respuesta = await fetch(`${url}/ventas/${id}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    ...(datos === undefined ? {} : { body: JSON.stringify(datos) }),
  });
  return { estado: respuesta.status, cuerpo: await respuesta.json() };
}

async function productoPrueba(nombre, precio, existencias) {
  const [resultado] = await database.query(
    'INSERT INTO productos (categoria_id, nombre, precio, existencias) VALUES (1, ?, ?, ?)',
    [nombre, precio, existencias]
  );
  return resultado.insertId;
}

before(async () => {
  const esquema = path.resolve(__dirname, '../database.sql');
  contenedor = docker('run', '-d', '--rm', '-p', '127.0.0.1::3306',
    '-e', 'MYSQL_DATABASE=panaderia', '-e', 'MYSQL_USER=panaderia',
    '-e', 'MYSQL_PASSWORD=prueba_ventas', '-e', 'MYSQL_ROOT_PASSWORD=prueba_root',
    '-v', `${esquema}:/docker-entrypoint-initdb.d/01-database.sql:ro`, 'mysql:8.4');

  let listo = false;
  for (let intento = 0; intento < 60; intento++) {
    try {
      sql('SELECT COUNT(*) FROM detalle_venta');
      listo = true;
      break;
    } catch (error) {
      if (intento === 59) {
        throw new Error('MySQL de prueba no pudo inicializarse.', { cause: error });
      }
      await esperar(1000);
    }
  }
  assert.ok(listo);

  sql(`INSERT INTO categorias (nombre) VALUES ('Pan');
       INSERT INTO clientes (nombre) VALUES ('Cliente de prueba');
       INSERT INTO productos (categoria_id, nombre, precio, existencias) VALUES
         (1, 'Concha', 15.50, 4), (1, 'Bolillo', 5.25, 3),
         (1, 'Producto A', 2.00, 3), (1, 'Producto B', 3.00, 3),
         (1, 'Última pieza', 10.00, 1)`);

  process.env.MYSQL_PASSWORD = 'prueba_ventas';
  process.env.MYSQL_HOST = '127.0.0.1';
  process.env.MYSQL_PORT = docker('port', contenedor, '3306/tcp').split(':').pop();
  const app = require('../server');
  database = require('../database');
  servidor = await new Promise(resolve => {
    const instancia = app.listen(0, '127.0.0.1', () => resolve(instancia));
  });
  url = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  try {
    if (servidor) {
      await new Promise((resolve, reject) => servidor.close(error => error ? reject(error) : resolve()));
    }
    if (database) {
      await database.end();
    }
  } finally {
    if (contenedor) {
      docker('stop', contenedor);
    }
  }
});

test('devuelve una lista vacía si no hay ventas', async () => {
  const respuesta = await fetch(`${url}/ventas`);
  assert.equal(respuesta.status, 200);
  assert.deepEqual(await respuesta.json(), []);
});

test('una base nueva carga datos de ejemplo después de crear las tablas', async () => {
  const esquema = path.resolve(__dirname, '../database.sql');
  const ejemplos = path.resolve(__dirname, '../datos_ejemplo.sql');
  const temporal = docker('run', '-d', '--rm',
    '-e', 'MYSQL_DATABASE=panaderia', '-e', 'MYSQL_ROOT_PASSWORD=prueba_root',
    '-v', `${esquema}:/docker-entrypoint-initdb.d/01-database.sql:ro`,
    '-v', `${ejemplos}:/docker-entrypoint-initdb.d/02-datos-ejemplo.sql:ro`, 'mysql:8.4');
  try {
    let resultado;
    for (let intento = 0; intento < 60; intento++) {
      try {
        resultado = docker('exec', '-e', 'MYSQL_PWD=prueba_root', temporal, 'mysql',
          '-h', '127.0.0.1', '-u', 'root', '-D', 'panaderia', '-N', '-B', '-e',
          `SELECT (SELECT COUNT(*) FROM categorias),
                  (SELECT COUNT(*) FROM productos p JOIN categorias c ON p.categoria_id = c.id
                   WHERE p.precio > 0 AND p.existencias > 0),
                  (SELECT COUNT(*) FROM clientes), (SELECT COUNT(*) FROM ventas)`);
        break;
      } catch (error) {
        if (intento === 59) {
          throw new Error('MySQL con datos de ejemplo no pudo inicializarse.', { cause: error });
        }
        await esperar(1000);
      }
    }
    assert.equal(resultado, '2\t3\t1\t0');
  } finally {
    docker('stop', temporal);
  }
});

test('la migración conserva ventas existentes y agrega el estado', () => {
  sqlRoot(`CREATE DATABASE prueba_migracion;
           CREATE TABLE prueba_migracion.ventas (
             id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
             cliente_id INT UNSIGNED NOT NULL,
             fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
           );
           INSERT INTO prueba_migracion.ventas (cliente_id) VALUES (7)`);
  const migracion = readFileSync(path.resolve(__dirname, '../migracion_estado_ventas.sql'), 'utf8');
  docker('exec', '-e', 'MYSQL_PWD=prueba_root', contenedor, 'mysql',
    '-u', 'root', '-D', 'prueba_migracion', '-e', migracion);
  assert.equal(sqlRoot('SELECT CONCAT(id, \":\", cliente_id, \":\", estado) FROM prueba_migracion.ventas'),
    '1:7:registrada');
  const definicion = esquema => sqlRoot(
    `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = '${esquema}' AND TABLE_NAME = 'ventas' AND COLUMN_NAME = 'estado'`
  );
  assert.equal(definicion('prueba_migracion'), definicion('panaderia'));
});

test('la suma de ventas es NULL si todavía no hay detalles', async () => {
  const consulta = readFileSync(path.resolve(__dirname, '../consultas.sql'), 'utf8').split(';')[9];
  const [filas] = await database.query(consulta);
  assert.equal(filas[0].total_vendido, null);
});

test('registra venta, detalle, precio y existencias', async () => {
  const respuesta = await vender([{ producto_id: 1, cantidad: 2 }, { producto_id: 2, cantidad: 1 }]);
  assert.equal(respuesta.estado, 201);
  assert.deepEqual(respuesta.cuerpo, {
    id: 1,
    cliente_id: 1,
    productos: [
      { producto_id: 1, cantidad: 2, precio_unitario: '15.50' },
      { producto_id: 2, cantidad: 1, precio_unitario: '5.25' },
    ],
    total: '36.25',
  });
  assert.equal(sql('SELECT GROUP_CONCAT(existencias ORDER BY id) FROM productos WHERE id IN (1, 2)'), '2,2');
  assert.equal(sql('SELECT COUNT(*) FROM detalle_venta WHERE venta_id = 1'), '2');
});

test('rechaza datos inválidos y no cambia los datos si falta inventario o registros', async () => {
  assert.equal((await vender([])).estado, 400);
  assert.equal((await vender([{ producto_id: 1, cantidad: 0 }])).estado, 400);
  assert.equal((await vender([{ producto_id: 1, cantidad: 1 }, { producto_id: 1, cantidad: 1 }])).estado, 400);
  assert.equal((await vender([{ producto_id: 1, cantidad: 1 }], 999)).estado, 404);
  assert.equal((await vender([{ producto_id: 1, cantidad: 1 }, { producto_id: 999, cantidad: 1 }])).estado, 404);
  assert.equal((await vender([{ producto_id: 1, cantidad: 3 }])).estado, 409);
  assert.equal(sql('SELECT COUNT(*) FROM ventas'), '1');
  assert.equal(sql('SELECT existencias FROM productos WHERE id = 1'), '2');
});

test('revierte toda la venta si falla al guardar un detalle', async () => {
  sqlRoot(`CREATE TRIGGER fallar_detalle BEFORE INSERT ON detalle_venta FOR EACH ROW
           SET NEW.cantidad = IF(NEW.producto_id = 4, 0, NEW.cantidad)`);
  try {
    const respuesta = await vender([{ producto_id: 3, cantidad: 1 }, { producto_id: 4, cantidad: 1 }]);
    assert.equal(respuesta.estado, 503);
    assert.ok(respuesta.cuerpo.error);
    assert.equal(sql('SELECT COUNT(*) FROM ventas'), '1');
    assert.equal(sql('SELECT GROUP_CONCAT(existencias ORDER BY id) FROM productos WHERE id IN (3, 4)'), '3,3');
    assert.equal(sql('SELECT COUNT(*) FROM detalle_venta'), '2');
  } finally {
    sqlRoot('DROP TRIGGER fallar_detalle');
  }
});

test('impide vender dos veces la última pieza en solicitudes simultáneas', async () => {
  const respuestas = await Promise.all([
    vender([{ producto_id: 5, cantidad: 1 }]),
    vender([{ producto_id: 5, cantidad: 1 }]),
  ]);
  assert.deepEqual(respuestas.map(respuesta => respuesta.estado).sort(), [201, 409]);
  assert.equal(sql('SELECT existencias FROM productos WHERE id = 5'), '0');
  assert.equal(sql('SELECT COUNT(*) FROM ventas'), '2');
});

test('consulta ventas con sus detalles y precios históricos', async () => {
  sql('UPDATE productos SET precio = 30.00 WHERE id = 1');
  sql('INSERT INTO ventas (cliente_id) VALUES (1)');

  const respuesta = await fetch(`${url}/ventas`);
  assert.equal(respuesta.status, 200);
  const ventas = await respuesta.json();
  assert.equal(ventas.length, 3);
  assert.ok(ventas[0].id > ventas[1].id && ventas[1].id > ventas[2].id);
  assert.deepEqual(ventas[0].productos, []);
  assert.equal(ventas[0].total, '0.00');

  const primera = ventas.find(venta => venta.id === 1);
  assert.equal(primera.cliente_id, 1);
  assert.equal(primera.estado, 'registrada');
  assert.equal(primera.cliente, 'Cliente de prueba');
  assert.match(primera.fecha, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.equal(primera.total, '36.25');
  assert.deepEqual(primera.productos, [
    { producto_id: 1, nombre: 'Concha', cantidad: 2, precio_unitario: '15.50' },
    { producto_id: 2, nombre: 'Bolillo', cantidad: 1, precio_unitario: '5.25' },
  ]);
});

test('ejecuta las diez consultas básicas', async () => {
  sql(`INSERT INTO categorias (nombre) VALUES ('Sin productos');
       INSERT INTO clientes (nombre) VALUES ('Sin compras');
       INSERT INTO productos (categoria_id, nombre, precio, existencias) VALUES
         (1, 'Seis piezas', 20.00, 6), (1, 'Cinco piezas', 20.01, 5)`);

  const consultas = readFileSync(path.resolve(__dirname, '../consultas.sql'), 'utf8')
    .split(';')
    .map(consulta => consulta.trim())
    .filter(Boolean);
  assert.equal(consultas.length, 10);
  const resultados = [];
  for (const consulta of consultas) {
    const [filas] = await database.query(consulta);
    resultados.push(filas);
  }

  assert.deepEqual(resultados[0].map(categoria => categoria.nombre), ['Pan', 'Sin productos']);
  assert.equal(resultados[1].length, 7);
  assert.deepEqual(resultados[2].map(producto => producto.id), [5, 1, 2, 3, 4, 7]);
  assert.deepEqual(resultados[3].map(producto => producto.id), [1, 7]);
  assert.equal(resultados[4].length, 7);
  assert.deepEqual(resultados[4][0], { producto: 'Concha', categoria: 'Pan' });
  assert.deepEqual(resultados[5].map(cliente => cliente.nombre), ['Cliente de prueba', 'Sin compras']);
  assert.equal(resultados[6].length, 3);
  assert.equal(resultados[6][0].cliente, 'Cliente de prueba');
  assert.equal(resultados[7].length, 3);
  assert.deepEqual(resultados[7][0], {
    venta_id: 1, producto: 'Concha', cantidad: 2, precio_unitario: '15.50',
  });
  assert.equal(resultados[8][0].total_ventas, 3);
  assert.equal(resultados[9][0].total_vendido, '46.25');
});

test('cancela una venta, conserva su historial y excluye sus importes', async () => {
  const respuesta = await cancelar(1);
  assert.equal(respuesta.estado, 200);
  assert.equal(respuesta.cuerpo.estado, 'cancelada');
  assert.equal(sql('SELECT GROUP_CONCAT(existencias ORDER BY id) FROM productos WHERE id IN (1, 2)'), '4,3');
  assert.equal(sql('SELECT COUNT(*) FROM detalle_venta WHERE venta_id = 1'), '2');
  assert.equal((await cancelar(1)).estado, 409);
  assert.equal((await cancelar(99999)).estado, 404);
  assert.equal((await cancelar('abc')).estado, 400);

  const ventas = await (await fetch(`${url}/ventas`)).json();
  const venta = ventas.find(item => item.id === 1);
  assert.equal(venta.estado, 'cancelada');
  assert.equal(venta.total, '36.25');
  assert.equal(venta.productos.length, 2);

  const consultas = readFileSync(path.resolve(__dirname, '../consultas.sql'), 'utf8').split(';');
  const [ventasRegistradas] = await database.query(consultas[6]);
  const [detallesRegistrados] = await database.query(consultas[7]);
  const [conteo] = await database.query(consultas[8]);
  const [total] = await database.query(consultas[9]);
  assert.ok(ventasRegistradas.every(item => item.id !== 1));
  assert.ok(detallesRegistrados.every(item => item.venta_id !== 1));
  assert.equal(conteo[0].total_ventas, 2);
  assert.equal(total[0].total_vendido, '10.00');
});

test('revierte la devolución de inventario si falla la cancelación', async () => {
  const venta = await vender([{ producto_id: 3, cantidad: 1 }]);
  assert.equal(venta.estado, 201);
  assert.equal(sql('SELECT existencias FROM productos WHERE id = 3'), '2');

  sqlRoot('CREATE TRIGGER fallar_cancelacion BEFORE UPDATE ON ventas FOR EACH ROW SET NEW.estado = NULL');
  try {
    const respuesta = await cancelar(venta.cuerpo.id);
    assert.equal(respuesta.estado, 503);
    assert.ok(respuesta.cuerpo.error);
    assert.equal(sql('SELECT existencias FROM productos WHERE id = 3'), '2');
    assert.equal(sql(`SELECT estado FROM ventas WHERE id = ${venta.cuerpo.id}`), 'registrada');
  } finally {
    sqlRoot('DROP TRIGGER fallar_cancelacion');
  }

  sql('UPDATE productos SET existencias = 4294967295 WHERE id = 3');
  assert.equal((await cancelar(venta.cuerpo.id)).estado, 409);
  assert.equal(sql('SELECT existencias FROM productos WHERE id = 3'), '4294967295');
  assert.equal(sql(`SELECT estado FROM ventas WHERE id = ${venta.cuerpo.id}`), 'registrada');
});

test('una cancelación simultánea devuelve las piezas solo una vez', async () => {
  const id = Number(sql('SELECT venta_id FROM detalle_venta WHERE producto_id = 5'));
  const respuestas = await Promise.all([cancelar(id), cancelar(id)]);
  assert.deepEqual(respuestas.map(respuesta => respuesta.estado).sort(), [200, 409]);
  assert.equal(sql('SELECT existencias FROM productos WHERE id = 5'), '1');
  assert.equal(sql(`SELECT estado FROM ventas WHERE id = ${id}`), 'cancelada');
});

test('permite corregir una venta cancelada registrando otra', async () => {
  const nueva = await vender([{ producto_id: 1, cantidad: 2 }]);
  assert.equal(nueva.estado, 201);
  assert.equal(sql('SELECT estado FROM ventas WHERE id = 1'), 'cancelada');
  assert.equal(sql(`SELECT estado FROM ventas WHERE id = ${nueva.cuerpo.id}`), 'registrada');
  assert.equal(sql('SELECT existencias FROM productos WHERE id = 1'), '2');
});

test('restaura cantidades de detalles repetidos y permite cancelar ventas sin detalle', async () => {
  sql(`INSERT INTO ventas (cliente_id) VALUES (1), (1);
       SET @id_con_detalles = LAST_INSERT_ID();
       INSERT INTO detalle_venta (venta_id, producto_id, cantidad, precio_unitario)
         VALUES (@id_con_detalles, 4, 1, 3.00), (@id_con_detalles, 4, 2, 3.00);
       UPDATE productos SET existencias = 0 WHERE id = 4`);
  const idConDetalles = Number(sql('SELECT MAX(venta_id) FROM detalle_venta WHERE producto_id = 4'));
  const idSinDetalles = Number(sql('SELECT MAX(id) FROM ventas'));
  assert.equal((await cancelar(idConDetalles)).estado, 200);
  assert.equal(sql('SELECT existencias FROM productos WHERE id = 4'), '3');
  assert.equal((await cancelar(idSinDetalles)).estado, 200);
});

test('CRUD de categorías, productos y clientes', async () => {
  async function solicitar(metodo, ruta, datos) {
    const respuesta = await fetch(`${url}${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json' },
      ...(datos === undefined ? {} : { body: JSON.stringify(datos) }),
    });
    return { estado: respuesta.status, cuerpo: await respuesta.json() };
  }

  const categoria = await solicitar('POST', '/categorias', { nombre: 'Categoría temporal' });
  assert.equal(categoria.estado, 201);
  const categoriaId = categoria.cuerpo.id;
  assert.equal((await solicitar('PUT', `/categorias/${categoriaId}`, { nombre: 'Categoría actualizada' })).estado, 200);
  assert.ok((await solicitar('GET', '/categorias')).cuerpo.some(item =>
    item.id === categoriaId && item.nombre === 'Categoría actualizada'));

  const cliente = await solicitar('POST', '/clientes', { nombre: 'Cliente temporal' });
  assert.equal(cliente.estado, 201);
  const clienteId = cliente.cuerpo.id;
  assert.equal((await solicitar('PUT', `/clientes/${clienteId}`, {
    nombre: 'Cliente actualizado', telefono: '12345',
  })).estado, 200);
  assert.ok((await solicitar('GET', '/clientes')).cuerpo.some(item =>
    item.id === clienteId && item.telefono === '12345'));

  const producto = await solicitar('POST', '/productos', {
    categoria_id: categoriaId, nombre: 'Producto temporal', precio: '5.00', existencias: 3,
  });
  assert.equal(producto.estado, 201);
  const productoId = producto.cuerpo.id;
  assert.equal((await solicitar('PUT', `/productos/${productoId}`, {
    categoria_id: categoriaId, nombre: 'Producto actualizado', precio: '7.00', existencias: 2,
  })).estado, 200);
  assert.ok((await solicitar('GET', '/productos')).cuerpo.some(item =>
    item.id === productoId && item.precio === '7.00' && item.existencias === 2));
  assert.equal((await solicitar('DELETE', `/categorias/${categoriaId}`)).estado, 409);

  assert.equal((await solicitar('DELETE', `/productos/${productoId}`)).estado, 200);
  assert.equal((await solicitar('DELETE', `/categorias/${categoriaId}`)).estado, 200);
  assert.equal((await solicitar('DELETE', `/clientes/${clienteId}`)).estado, 200);
  assert.equal((await solicitar('DELETE', `/productos/${productoId}`)).estado, 404);
});

test('actualiza y elimina una venta restaurando inventario y respetando precios históricos', async () => {
  const a = await productoPrueba('Edición A', '10.00', 5);
  const b = await productoPrueba('Edición B', '5.00', 4);
  const c = await productoPrueba('Edición C', '7.00', 3);
  const venta = await vender([{ producto_id: a, cantidad: 2 }, { producto_id: b, cantidad: 1 }]);
  const id = venta.cuerpo.id;
  assert.equal(venta.estado, 201);
  const original = await solicitarVenta('GET', id);
  assert.equal(original.estado, 200);
  await database.query('UPDATE productos SET precio = 20 WHERE id = ?', [a]);

  const actualizada = await solicitarVenta('PUT', id, {
    cliente_id: 2, productos: [{ producto_id: a, cantidad: 3 }, { producto_id: c, cantidad: 2 }],
  });
  assert.equal(actualizada.estado, 200);
  assert.deepEqual(actualizada.cuerpo.productos, [
    { producto_id: a, cantidad: 3, precio_unitario: '10.00' },
    { producto_id: c, cantidad: 2, precio_unitario: '7.00' },
  ]);
  assert.equal(actualizada.cuerpo.total, '44.00');
  assert.equal(sql(`SELECT GROUP_CONCAT(existencias ORDER BY id) FROM productos WHERE id IN (${a},${b},${c})`), '2,4,1');
  const consulta = await solicitarVenta('GET', id);
  assert.equal(consulta.cuerpo.fecha, original.cuerpo.fecha);
  assert.equal(consulta.cuerpo.cliente_id, 2);

  assert.equal((await solicitarVenta('DELETE', id)).estado, 200);
  assert.equal(sql(`SELECT GROUP_CONCAT(existencias ORDER BY id) FROM productos WHERE id IN (${a},${b},${c})`), '5,4,3');
  assert.equal(sql(`SELECT COUNT(*) FROM detalle_venta WHERE venta_id = ${id}`), '0');
  assert.equal((await solicitarVenta('GET', id)).estado, 404);
  assert.equal((await solicitarVenta('DELETE', id)).estado, 404);
  assert.equal((await solicitarVenta('GET', 'abc')).estado, 400);
  assert.equal((await solicitarVenta('PUT', '0', {})).estado, 400);
  assert.equal((await solicitarVenta('DELETE', 'abc')).estado, 400);
});

test('rechaza ediciones inválidas y revierte fallos sin cambiar la venta ni el inventario', async () => {
  const a = await productoPrueba('Reversión A', '4.00', 3);
  const b = await productoPrueba('Reversión B', '6.00', 2);
  const venta = await vender([{ producto_id: a, cantidad: 1 }]);
  const id = venta.cuerpo.id;
  const original = (await solicitarVenta('GET', id)).cuerpo;
  const datos = productos => ({ cliente_id: 1, productos });
  assert.equal((await solicitarVenta('PUT', id, datos([]))).estado, 400);
  assert.equal((await solicitarVenta('PUT', id, datos([{ producto_id: a, cantidad: 1 }, { producto_id: a, cantidad: 1 }]))).estado, 400);
  assert.equal((await solicitarVenta('PUT', 999999, datos([{ producto_id: a, cantidad: 1 }]))).estado, 404);
  assert.equal((await solicitarVenta('PUT', id, { cliente_id: 999999, productos: [{ producto_id: a, cantidad: 1 }] })).estado, 404);
  assert.equal((await solicitarVenta('PUT', id, datos([{ producto_id: 999999, cantidad: 1 }]))).estado, 404);
  assert.equal((await solicitarVenta('PUT', id, datos([{ producto_id: a, cantidad: 4 }]))).estado, 409);

  sqlRoot(`CREATE TRIGGER fallar_edicion BEFORE INSERT ON detalle_venta FOR EACH ROW
           SET NEW.cantidad = IF(NEW.producto_id = ${b}, 0, NEW.cantidad)`);
  try {
    assert.equal((await solicitarVenta('PUT', id, datos([
      { producto_id: a, cantidad: 2 }, { producto_id: b, cantidad: 1 },
    ]))).estado, 503);
  } finally {
    sqlRoot('DROP TRIGGER fallar_edicion');
  }
  assert.deepEqual((await solicitarVenta('GET', id)).cuerpo, original);
  assert.equal(sql(`SELECT GROUP_CONCAT(existencias ORDER BY id) FROM productos WHERE id IN (${a},${b})`), '2,2');

  assert.equal((await cancelar(id)).estado, 200);
  assert.equal((await solicitarVenta('PUT', id, datos([{ producto_id: a, cantidad: 1 }]))).estado, 409);
  assert.equal((await solicitarVenta('DELETE', id)).estado, 200);
  assert.equal(sql(`SELECT existencias FROM productos WHERE id = ${a}`), '3');
});

test('rechaza desbordamientos y precios históricos distintos sin perder información', async () => {
  const a = await productoPrueba('Histórico', '3.00', 2);
  const b = await productoPrueba('Reemplazo', '2.00', 2);
  const venta = await vender([{ producto_id: a, cantidad: 1 }]);
  const id = venta.cuerpo.id;
  await database.query('INSERT INTO detalle_venta (venta_id, producto_id, cantidad, precio_unitario) VALUES (?, ?, 1, 4.00)', [id, a]);
  await database.query('UPDATE productos SET existencias = 0 WHERE id = ?', [a]);
  const datos = productos => ({ cliente_id: 1, productos });
  assert.equal((await solicitarVenta('PUT', id, datos([{ producto_id: a, cantidad: 1 }]))).estado, 409);
  assert.equal(sql(`SELECT COUNT(*) FROM detalle_venta WHERE venta_id = ${id}`), '2');
  await database.query('UPDATE productos SET existencias = 4294967295 WHERE id = ?', [a]);
  assert.equal((await solicitarVenta('PUT', id, datos([{ producto_id: b, cantidad: 1 }]))).estado, 409);
  assert.equal((await solicitarVenta('DELETE', id)).estado, 409);
  assert.equal(sql(`SELECT COUNT(*) FROM detalle_venta WHERE venta_id = ${id}`), '2');
  await database.query('UPDATE productos SET existencias = 0 WHERE id = ?', [a]);
  assert.equal((await solicitarVenta('PUT', id, datos([{ producto_id: b, cantidad: 1 }]))).estado, 200);
  assert.equal(sql(`SELECT existencias FROM productos WHERE id = ${a}`), '2');
});

test('revierte la eliminación si falla después de devolver el inventario', async () => {
  const producto = await productoPrueba('Eliminación con fallo', '2.00', 3);
  const venta = await vender([{ producto_id: producto, cantidad: 1 }]);
  const id = venta.cuerpo.id;
  sqlRoot("CREATE TRIGGER fallar_eliminacion BEFORE DELETE ON ventas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Fallo de prueba'");
  try {
    assert.equal((await solicitarVenta('DELETE', id)).estado, 503);
  } finally {
    sqlRoot('DROP TRIGGER fallar_eliminacion');
  }
  assert.equal(sql(`SELECT existencias FROM productos WHERE id = ${producto}`), '2');
  assert.equal(sql(`SELECT COUNT(*) FROM detalle_venta WHERE venta_id = ${id}`), '1');
  assert.equal((await solicitarVenta('GET', id)).cuerpo.estado, 'registrada');
});

test('las actualizaciones simultáneas no venden dos veces la última pieza', async () => {
  const idProducto = await productoPrueba('Edición simultánea', '2.00', 3);
  const primera = await vender([{ producto_id: idProducto, cantidad: 1 }]);
  const segunda = await vender([{ producto_id: idProducto, cantidad: 1 }]);
  const datos = { cliente_id: 1, productos: [{ producto_id: idProducto, cantidad: 2 }] };
  const resultados = await Promise.all([
    solicitarVenta('PUT', primera.cuerpo.id, datos),
    solicitarVenta('PUT', segunda.cuerpo.id, datos),
  ]);
  assert.deepEqual(resultados.map(resultado => resultado.estado).sort(), [200, 409]);
  assert.equal(sql(`SELECT existencias FROM productos WHERE id = ${idProducto}`), '0');
});

test('cancelar y eliminar simultáneamente devuelve inventario una sola vez', async () => {
  const producto = await productoPrueba('Eliminación simultánea', '2.00', 2);
  const venta = await vender([{ producto_id: producto, cantidad: 1 }]);
  const resultados = await Promise.all([cancelar(venta.cuerpo.id), solicitarVenta('DELETE', venta.cuerpo.id)]);
  assert.equal(resultados[1].estado, 200);
  assert.ok([200, 404].includes(resultados[0].estado));
  assert.equal(sql(`SELECT existencias FROM productos WHERE id = ${producto}`), '2');
  assert.equal((await solicitarVenta('GET', venta.cuerpo.id)).estado, 404);
});

test('informa si no se pueden consultar las ventas', async () => {
  await database.end();
  database = null;
  const respuesta = await fetch(`${url}/ventas`);
  assert.equal(respuesta.status, 503);
  assert.ok((await respuesta.json()).error);
  const cancelacion = await cancelar(1);
  assert.equal(cancelacion.estado, 503);
  assert.ok(cancelacion.cuerpo.error);
});
