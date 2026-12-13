const express = require('express');
const database = require('./database');

const app = express();
const port = 3000;

app.use(express.json());

function esIdValido(id) {
  const numero = Number(id);
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(numero) && numero <= 4294967295;
}

function esNombreValido(nombre) {
  return typeof nombre === 'string' && nombre.trim() !== '' && Array.from(nombre.trim()).length <= 100;
}

function esCategoriaValida(datos) {
  return datos && typeof datos === 'object' && !Array.isArray(datos) && esNombreValido(datos.nombre);
}

class ErrorVenta extends Error {
  constructor(mensaje, estado) {
    super(mensaje);
    this.estado = estado;
  }
}

async function ejecutarTransaccion(operacion) {
  let conexion = await database.getConnection();
  let transaccionIniciada = false;
  try {
    await conexion.beginTransaction();
    transaccionIniciada = true;
    const resultado = await operacion(conexion);
    await conexion.commit();
    transaccionIniciada = false;
    return resultado;
  } catch (error) {
    if (transaccionIniciada) {
      try {
        await conexion.rollback();
      } catch (errorRollback) {
        console.error('Error al revertir la transacción:', errorRollback.message);
        conexion.destroy();
        conexion = null;
        throw new Error('No se pudo revertir la transacción.', { cause: errorRollback });
      }
    }
    throw error;
  } finally {
    if (conexion) {
      conexion.release();
    }
  }
}

function validarVenta(datos) {
  const { cliente_id, productos } = datos || {};
  if (!Number.isInteger(cliente_id) || !esIdValido(cliente_id)) {
    return { error: 'El identificador del cliente no es válido.' };
  }
  if (!Array.isArray(productos) || productos.length === 0) {
    return { error: 'La venta debe incluir al menos un producto.' };
  }

  const ids = new Set();
  for (const producto of productos) {
    if (!producto || !Number.isInteger(producto.producto_id) || !esIdValido(producto.producto_id) ||
        !Number.isInteger(producto.cantidad) || !esIdValido(producto.cantidad)) {
      return { error: 'Cada producto debe tener un identificador y una cantidad válidos.' };
    }
    if (ids.has(producto.producto_id)) {
      return { error: 'Cada producto debe aparecer una sola vez en la venta.' };
    }
    ids.add(producto.producto_id);
  }
  return { cliente_id, productos, ids };
}

async function obtenerDetallesVenta(conexion, id) {
  // La venta ya está bloqueada; bloquear también los rangos de detalle causa interbloqueos.
  const [filas] = await conexion.query(
    'SELECT producto_id, cantidad, precio_unitario FROM detalle_venta WHERE venta_id = ? ORDER BY producto_id, id',
    [id]
  );
  const detalles = new Map();
  for (const fila of filas) {
    const anterior = detalles.get(fila.producto_id);
    if (anterior) {
      anterior.cantidad += BigInt(fila.cantidad);
      anterior.preciosDistintos ||= anterior.precio !== fila.precio_unitario;
    } else {
      detalles.set(fila.producto_id, {
        cantidad: BigInt(fila.cantidad),
        precio: fila.precio_unitario,
        preciosDistintos: false,
      });
    }
  }
  return detalles;
}

async function bloquearProductos(conexion, ids) {
  if (ids.length === 0) {
    return new Map();
  }
  const [filas] = await conexion.query(
    'SELECT id, precio, existencias FROM productos WHERE id IN (?) ORDER BY id FOR UPDATE',
    [ids]
  );
  return new Map(filas.map(fila => [fila.id, fila]));
}

async function devolverExistencias(conexion, detalles) {
  const ids = [...detalles.keys()].sort((a, b) => a - b);
  const productos = await bloquearProductos(conexion, ids);
  if (productos.size !== detalles.size) {
    throw new Error('Falta un producto relacionado con la venta.');
  }

  for (const [id, detalle] of detalles) {
    if (BigInt(productos.get(id).existencias) + detalle.cantidad > 4294967295n) {
      throw new ErrorVenta(`Las existencias del producto ${id} superarían el límite.`, 409);
    }
  }
  for (const [id, detalle] of detalles) {
    await conexion.query(
      'UPDATE productos SET existencias = existencias + ? WHERE id = ?',
      [detalle.cantidad.toString(), id]
    );
  }
}

function validarCliente(datos) {
  if (!datos || typeof datos !== 'object' || Array.isArray(datos) || !esNombreValido(datos.nombre)) {
    return { error: 'El nombre debe tener entre 1 y 100 caracteres.' };
  }

  if (datos.telefono != null &&
      (typeof datos.telefono !== 'string' || Array.from(datos.telefono.trim()).length > 20)) {
    return { error: 'El teléfono debe ser texto de hasta 20 caracteres.' };
  }

  return {
    cliente: {
      nombre: datos.nombre.trim(),
      telefono: datos.telefono == null ? null : datos.telefono.trim(),
    },
  };
}

function validarProducto(datos, { exigirExistencias = false } = {}) {
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
    return { error: 'Envía los datos del producto en formato JSON.' };
  }

  const { categoria_id, nombre, precio } = datos;
  const existencias = datos.existencias === undefined ? 0 : datos.existencias;
  const precioTexto = typeof precio === 'string' || typeof precio === 'number' ? String(precio) : '';

  if (!Number.isInteger(categoria_id) || categoria_id < 1 || categoria_id > 4294967295) {
    return { error: 'La categoría debe ser un identificador válido.' };
  }

  if (!esNombreValido(nombre)) {
    return { error: 'El nombre debe tener entre 1 y 100 caracteres.' };
  }

  if (!/^\d{1,8}(\.\d{1,2})?$/.test(precioTexto) || Number(precioTexto) <= 0) {
    return { error: 'El precio debe ser mayor que cero y tener hasta dos decimales.' };
  }

  if ((exigirExistencias && datos.existencias === undefined) ||
      !Number.isInteger(existencias) || existencias < 0 || existencias > 4294967295) {
    return { error: 'Las existencias deben ser un número entero no negativo válido.' };
  }

  return {
    producto: {
      categoria_id,
      nombre: nombre.trim(),
      precio: Number(precioTexto).toFixed(2),
      existencias,
    },
  };
}

app.get('/', (req, res) => {
  res.json({ mensaje: 'API de la panadería funcionando' });
});

app.get('/conexion', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  try {
    const [rows] = await database.query('SELECT DATABASE() AS base_de_datos');
    res.json({ mensaje: 'Conexión a MySQL correcta', base_de_datos: rows[0].base_de_datos });
  } catch (error) {
    console.error('Error al conectar con MySQL:', error.message);
    res.status(503).json({ error: 'No se pudo conectar con MySQL.' });
  }
});

app.get('/categorias', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  try {
    const [categorias] = await database.query('SELECT id, nombre FROM categorias ORDER BY id');
    res.json(categorias);
  } catch (error) {
    console.error('Error al consultar categorías:', error.message);
    res.status(503).json({ error: 'No se pudieron consultar las categorías.' });
  }
});

app.post('/categorias', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  if (!esCategoriaValida(req.body)) {
    return res.status(400).json({ error: 'El nombre debe tener entre 1 y 100 caracteres.' });
  }

  const nombre = req.body.nombre.trim();

  try {
    const [resultado] = await database.query('INSERT INTO categorias (nombre) VALUES (?)', [nombre]);
    res.status(201).json({ id: resultado.insertId, nombre });
  } catch (error) {
    console.error('Error al crear la categoría:', error.message);
    res.status(503).json({ error: 'No se pudo crear la categoría.' });
  }
});

app.put('/categorias/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador de la categoría no es válido.' });
  }

  if (!esCategoriaValida(req.body)) {
    return res.status(400).json({ error: 'El nombre debe tener entre 1 y 100 caracteres.' });
  }

  const id = Number(req.params.id);
  const nombre = req.body.nombre.trim();

  try {
    const [resultado] = await database.query('UPDATE categorias SET nombre = ? WHERE id = ?', [nombre, id]);
    if (resultado.affectedRows === 0) {
      return res.status(404).json({ error: 'La categoría no existe.' });
    }

    res.json({ id, nombre });
  } catch (error) {
    console.error('Error al actualizar la categoría:', error.message);
    res.status(503).json({ error: 'No se pudo actualizar la categoría.' });
  }
});

app.delete('/categorias/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador de la categoría no es válido.' });
  }
  const id = Number(req.params.id);

  try {
    const [resultado] = await database.query('DELETE FROM categorias WHERE id = ?', [id]);
    if (resultado.affectedRows === 0) {
      return res.status(404).json({ error: 'La categoría no existe.' });
    }

    res.json({ mensaje: 'Categoría eliminada correctamente.', id });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ error: 'No se puede eliminar una categoría con productos asociados.' });
    }

    console.error('Error al eliminar la categoría:', error.message);
    res.status(503).json({ error: 'No se pudo eliminar la categoría.' });
  }
});

app.get('/clientes', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  try {
    const [clientes] = await database.query('SELECT id, nombre, telefono FROM clientes ORDER BY id');
    res.json(clientes);
  } catch (error) {
    console.error('Error al consultar clientes:', error.message);
    res.status(503).json({ error: 'No se pudieron consultar los clientes.' });
  }
});

app.post('/clientes', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  const { cliente, error } = validarCliente(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    const [resultado] = await database.query(
      'INSERT INTO clientes (nombre, telefono) VALUES (?, ?)',
      [cliente.nombre, cliente.telefono]
    );
    res.status(201).json({ id: resultado.insertId, ...cliente });
  } catch (error) {
    console.error('Error al crear el cliente:', error.message);
    res.status(503).json({ error: 'No se pudo crear el cliente.' });
  }
});

app.put('/clientes/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador del cliente no es válido.' });
  }

  const { cliente, error } = validarCliente(req.body);
  if (error) {
    return res.status(400).json({ error });
  }
  const id = Number(req.params.id);

  try {
    const [resultado] = await database.query(
      'UPDATE clientes SET nombre = ?, telefono = ? WHERE id = ?',
      [cliente.nombre, cliente.telefono, id]
    );
    if (resultado.affectedRows === 0) {
      return res.status(404).json({ error: 'El cliente no existe.' });
    }

    res.json({ id, ...cliente });
  } catch (error) {
    console.error('Error al actualizar el cliente:', error.message);
    res.status(503).json({ error: 'No se pudo actualizar el cliente.' });
  }
});

app.delete('/clientes/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador del cliente no es válido.' });
  }
  const id = Number(req.params.id);

  try {
    const [resultado] = await database.query('DELETE FROM clientes WHERE id = ?', [id]);
    if (resultado.affectedRows === 0) {
      return res.status(404).json({ error: 'El cliente no existe.' });
    }

    res.json({ mensaje: 'Cliente eliminado correctamente.', id });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ error: 'No se puede eliminar un cliente con ventas registradas.' });
    }

    console.error('Error al eliminar el cliente:', error.message);
    res.status(503).json({ error: 'No se pudo eliminar el cliente.' });
  }
});

app.get('/productos', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  try {
    const [productos] = await database.query(
      'SELECT id, categoria_id, nombre, precio, existencias FROM productos ORDER BY id'
    );
    res.json(productos);
  } catch (error) {
    console.error('Error al consultar productos:', error.message);
    res.status(503).json({ error: 'No se pudieron consultar los productos.' });
  }
});

app.post('/productos', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  const { producto, error } = validarProducto(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    const [resultado] = await database.query(
      'INSERT INTO productos (categoria_id, nombre, precio, existencias) VALUES (?, ?, ?, ?)',
      [producto.categoria_id, producto.nombre, producto.precio, producto.existencias]
    );
    res.status(201).json({ id: resultado.insertId, ...producto });
  } catch (error) {
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'La categoría indicada no existe.' });
    }

    console.error('Error al crear el producto:', error.message);
    res.status(503).json({ error: 'No se pudo crear el producto.' });
  }
});

app.put('/productos/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador del producto no es válido.' });
  }
  const id = Number(req.params.id);

  const { producto, error } = validarProducto(req.body, { exigirExistencias: true });
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    const [resultado] = await database.query(
      'UPDATE productos SET categoria_id = ?, nombre = ?, precio = ?, existencias = ? WHERE id = ?',
      [producto.categoria_id, producto.nombre, producto.precio, producto.existencias, id]
    );
    if (resultado.affectedRows === 0) {
      return res.status(404).json({ error: 'El producto no existe.' });
    }

    res.json({ id, ...producto });
  } catch (error) {
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'La categoría indicada no existe.' });
    }

    console.error('Error al actualizar el producto:', error.message);
    res.status(503).json({ error: 'No se pudo actualizar el producto.' });
  }
});

app.delete('/productos/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador del producto no es válido.' });
  }
  const id = Number(req.params.id);

  try {
    const [resultado] = await database.query('DELETE FROM productos WHERE id = ?', [id]);
    if (resultado.affectedRows === 0) {
      return res.status(404).json({ error: 'El producto no existe.' });
    }

    res.json({ mensaje: 'Producto eliminado correctamente.', id });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ error: 'No se puede eliminar un producto incluido en una venta.' });
    }

    console.error('Error al eliminar el producto:', error.message);
    res.status(503).json({ error: 'No se pudo eliminar el producto.' });
  }
});

async function consultarVentas(id) {
  const [filas] = await database.query(`
      SELECT v.id, v.cliente_id, v.estado, c.nombre AS cliente,
             DATE_FORMAT(v.fecha, '%Y-%m-%d %H:%i:%s') AS fecha,
             d.id AS detalle_id, d.producto_id, p.nombre AS producto,
             d.cantidad, d.precio_unitario,
             COALESCE(t.total, 0.00) AS total
      FROM ventas v
      JOIN clientes c ON c.id = v.cliente_id
      LEFT JOIN detalle_venta d ON d.venta_id = v.id
      LEFT JOIN productos p ON p.id = d.producto_id
      LEFT JOIN (
        SELECT venta_id, SUM(cantidad * precio_unitario) AS total
        FROM detalle_venta
        GROUP BY venta_id
      ) t ON t.venta_id = v.id
      ${id === undefined ? '' : 'WHERE v.id = ?'}
      ORDER BY v.id DESC, d.id
    `, id === undefined ? [] : [id]);

  const ventas = new Map();
  for (const fila of filas) {
    if (!ventas.has(fila.id)) {
      ventas.set(fila.id, {
        id: fila.id,
        cliente_id: fila.cliente_id,
        estado: fila.estado,
        cliente: fila.cliente,
        fecha: fila.fecha,
        productos: [],
        total: fila.total,
      });
    }
    if (fila.detalle_id !== null) {
      ventas.get(fila.id).productos.push({
        producto_id: fila.producto_id,
        nombre: fila.producto,
        cantidad: fila.cantidad,
        precio_unitario: fila.precio_unitario,
      });
    }
  }
  return [...ventas.values()];
}

app.get('/ventas', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  try {
    res.json(await consultarVentas());
  } catch (error) {
    console.error('Error al consultar las ventas:', error.message);
    res.status(503).json({ error: 'No se pudieron consultar las ventas.' });
  }
});

app.get('/ventas/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }
  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador de la venta no es válido.' });
  }

  try {
    const [venta] = await consultarVentas(Number(req.params.id));
    if (!venta) {
      return res.status(404).json({ error: 'La venta no existe.' });
    }
    res.json(venta);
  } catch (error) {
    console.error('Error al consultar la venta:', error.message);
    res.status(503).json({ error: 'No se pudo consultar la venta.' });
  }
});

app.post('/ventas', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  const { cliente_id, productos, ids, error } = validarVenta(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    const resultado = await ejecutarTransaccion(async conexion => {
      const [clientes] = await conexion.query('SELECT id FROM clientes WHERE id = ? FOR SHARE', [cliente_id]);
      if (clientes.length === 0) {
        throw new ErrorVenta('El cliente no existe.', 404);
      }

      const idsOrdenados = [...ids].sort((a, b) => a - b);
      const [filas] = await conexion.query(
        'SELECT id, precio, existencias FROM productos WHERE id IN (?) ORDER BY id FOR UPDATE',
        [idsOrdenados]
      );
      if (filas.length !== ids.size) {
        throw new ErrorVenta('Uno o más productos no existen.', 404);
      }
      const productosGuardados = new Map(filas.map(fila => [fila.id, fila]));
      for (const producto of productos) {
        if (productosGuardados.get(producto.producto_id).existencias < producto.cantidad) {
          throw new ErrorVenta(`Existencias insuficientes para el producto ${producto.producto_id}.`, 409);
        }
      }

      const [venta] = await conexion.query('INSERT INTO ventas (cliente_id) VALUES (?)', [cliente_id]);
      const detalle = [];
      for (const producto of productos) {
        const precio = productosGuardados.get(producto.producto_id).precio;
        await conexion.query(
          'INSERT INTO detalle_venta (venta_id, producto_id, cantidad, precio_unitario) VALUES (?, ?, ?, ?)',
          [venta.insertId, producto.producto_id, producto.cantidad, precio]
        );
        await conexion.query(
          'UPDATE productos SET existencias = existencias - ? WHERE id = ?',
          [producto.cantidad, producto.producto_id]
        );
        detalle.push({ producto_id: producto.producto_id, cantidad: producto.cantidad, precio_unitario: precio });
      }

      const [totales] = await conexion.query(
        'SELECT SUM(cantidad * precio_unitario) AS total FROM detalle_venta WHERE venta_id = ?',
        [venta.insertId]
      );
      return { id: venta.insertId, cliente_id, productos: detalle, total: totales[0].total };
    });
    res.status(201).json(resultado);
  } catch (error) {
    if (error instanceof ErrorVenta) {
      return res.status(error.estado).json({ error: error.message });
    }
    console.error('Error al registrar la venta:', error.message);
    res.status(503).json({ error: 'No se pudo registrar la venta.' });
  }
});

app.put('/ventas/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }
  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador de la venta no es válido.' });
  }
  const id = Number(req.params.id);
  const { cliente_id, productos, ids, error } = validarVenta(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    const resultado = await ejecutarTransaccion(async conexion => {
      const [ventas] = await conexion.query('SELECT estado FROM ventas WHERE id = ? FOR UPDATE', [id]);
      if (ventas.length === 0) {
        throw new ErrorVenta('La venta no existe.', 404);
      }
      if (ventas[0].estado === 'cancelada') {
        throw new ErrorVenta('No se puede actualizar una venta cancelada.', 409);
      }
      const [clientes] = await conexion.query('SELECT id FROM clientes WHERE id = ? FOR SHARE', [cliente_id]);
      if (clientes.length === 0) {
        throw new ErrorVenta('El cliente no existe.', 404);
      }

      const anteriores = await obtenerDetallesVenta(conexion, id);
      const idsOrdenados = [...new Set([...anteriores.keys(), ...ids])].sort((a, b) => a - b);
      const guardados = await bloquearProductos(conexion, idsOrdenados);
      if (idsOrdenados.some(productoId => !guardados.has(productoId))) {
        throw new ErrorVenta('Uno o más productos no existen.', 404);
      }
      const solicitados = new Map(productos.map(producto => [producto.producto_id, producto]));
      for (const productoId of idsOrdenados) {
        const anterior = anteriores.get(productoId);
        const solicitado = solicitados.get(productoId);
        if (solicitado && anterior && anterior.preciosDistintos) {
          throw new ErrorVenta(`El producto ${productoId} tiene distintos precios históricos en la venta.`, 409);
        }
        const existencias = BigInt(guardados.get(productoId).existencias) +
          (anterior ? anterior.cantidad : 0n) - BigInt(solicitado ? solicitado.cantidad : 0);
        if (existencias < 0n) {
          throw new ErrorVenta(`Existencias insuficientes para el producto ${productoId}.`, 409);
        }
        if (existencias > 4294967295n) {
          throw new ErrorVenta(`Las existencias del producto ${productoId} superarían el límite.`, 409);
        }
      }

      await conexion.query('UPDATE ventas SET cliente_id = ? WHERE id = ?', [cliente_id, id]);
      await conexion.query('DELETE FROM detalle_venta WHERE venta_id = ?', [id]);
      const detalle = [];
      for (const producto of productos) {
        const anterior = anteriores.get(producto.producto_id);
        const precio = anterior ? anterior.precio : guardados.get(producto.producto_id).precio;
        await conexion.query(
          'INSERT INTO detalle_venta (venta_id, producto_id, cantidad, precio_unitario) VALUES (?, ?, ?, ?)',
          [id, producto.producto_id, producto.cantidad, precio]
        );
        detalle.push({ producto_id: producto.producto_id, cantidad: producto.cantidad, precio_unitario: precio });
      }
      for (const productoId of idsOrdenados) {
        const anterior = anteriores.get(productoId);
        const solicitado = solicitados.get(productoId);
        const existencias = BigInt(guardados.get(productoId).existencias) +
          (anterior ? anterior.cantidad : 0n) - BigInt(solicitado ? solicitado.cantidad : 0);
        await conexion.query('UPDATE productos SET existencias = ? WHERE id = ?', [existencias.toString(), productoId]);
      }
      const [totales] = await conexion.query(
        'SELECT SUM(cantidad * precio_unitario) AS total FROM detalle_venta WHERE venta_id = ?',
        [id]
      );
      return { id, cliente_id, productos: detalle, total: totales[0].total };
    });
    res.json(resultado);
  } catch (error) {
    if (error instanceof ErrorVenta) {
      return res.status(error.estado).json({ error: error.message });
    }
    console.error('Error al actualizar la venta:', error.message);
    res.status(503).json({ error: 'No se pudo actualizar la venta.' });
  }
});

app.delete('/ventas/:id', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }
  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador de la venta no es válido.' });
  }
  const id = Number(req.params.id);

  try {
    const resultado = await ejecutarTransaccion(async conexion => {
      const [ventas] = await conexion.query('SELECT estado FROM ventas WHERE id = ? FOR UPDATE', [id]);
      if (ventas.length === 0) {
        throw new ErrorVenta('La venta no existe.', 404);
      }
      if (ventas[0].estado === 'registrada') {
        await devolverExistencias(conexion, await obtenerDetallesVenta(conexion, id));
      }
      await conexion.query('DELETE FROM detalle_venta WHERE venta_id = ?', [id]);
      await conexion.query('DELETE FROM ventas WHERE id = ?', [id]);
      return { id, mensaje: 'Venta eliminada permanentemente.' };
    });
    res.json(resultado);
  } catch (error) {
    if (error instanceof ErrorVenta) {
      return res.status(error.estado).json({ error: error.message });
    }
    console.error('Error al eliminar la venta:', error.message);
    res.status(503).json({ error: 'No se pudo eliminar la venta.' });
  }
});

app.post('/ventas/:id/cancelar', async (req, res) => {
  if (!database) {
    return res.status(503).json({ error: 'Falta configurar MYSQL_PASSWORD.' });
  }

  if (!esIdValido(req.params.id)) {
    return res.status(400).json({ error: 'El identificador de la venta no es válido.' });
  }
  const id = Number(req.params.id);

  try {
    const resultado = await ejecutarTransaccion(async conexion => {
      const [ventas] = await conexion.query('SELECT estado FROM ventas WHERE id = ? FOR UPDATE', [id]);
      if (ventas.length === 0) {
        throw new ErrorVenta('La venta no existe.', 404);
      }
      if (ventas[0].estado === 'cancelada') {
        throw new ErrorVenta('La venta ya está cancelada.', 409);
      }

      await devolverExistencias(conexion, await obtenerDetallesVenta(conexion, id));

      await conexion.query("UPDATE ventas SET estado = 'cancelada' WHERE id = ?", [id]);
      return { id, estado: 'cancelada', mensaje: 'Venta cancelada y existencias restauradas.' };
    });
    res.json(resultado);
  } catch (error) {
    if (error instanceof ErrorVenta) {
      return res.status(error.estado).json({ error: error.message });
    }
    console.error('Error al cancelar la venta:', error.message);
    res.status(503).json({ error: 'No se pudo cancelar la venta.' });
  }
});

if (require.main === module) {
  app.listen(port, () => {
    console.log(`API disponible en el puerto ${port}`);
  });
}

module.exports = app;
