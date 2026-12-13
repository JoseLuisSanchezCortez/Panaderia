-- 1. Mostrar todas las categorías.
SELECT id, nombre
FROM categorias
ORDER BY id;

-- 2. Mostrar todos los productos.
SELECT id, nombre, precio, existencias
FROM productos
ORDER BY id;

-- 3. Mostrar productos con cinco piezas o menos.
SELECT id, nombre, existencias
FROM productos
WHERE existencias <= 5
ORDER BY existencias, id;

-- 4. Mostrar productos con precio mayor a 20.
SELECT id, nombre, precio
FROM productos
WHERE precio > 20
ORDER BY id;

-- 5. Mostrar cada producto con su categoría.
SELECT productos.nombre AS producto, categorias.nombre AS categoria
FROM productos
JOIN categorias ON productos.categoria_id = categorias.id
ORDER BY productos.id;

-- 6. Mostrar todos los clientes.
SELECT id, nombre, telefono
FROM clientes
ORDER BY id;

-- 7. Mostrar las ventas registradas con el nombre del cliente.
SELECT ventas.id, ventas.fecha, clientes.nombre AS cliente
FROM ventas
JOIN clientes ON ventas.cliente_id = clientes.id
WHERE ventas.estado = 'registrada'
ORDER BY ventas.id;

-- 8. Mostrar los productos incluidos en ventas registradas.
SELECT detalle_venta.venta_id, productos.nombre AS producto,
       detalle_venta.cantidad, detalle_venta.precio_unitario
FROM detalle_venta
JOIN productos ON detalle_venta.producto_id = productos.id
JOIN ventas ON detalle_venta.venta_id = ventas.id
WHERE ventas.estado = 'registrada'
ORDER BY detalle_venta.id;

-- 9. Contar las ventas registradas, sin incluir las canceladas.
SELECT COUNT(*) AS total_ventas
FROM ventas
WHERE estado = 'registrada';

-- 10. Sumar el importe de los productos de ventas registradas.
SELECT SUM(cantidad * precio_unitario) AS total_vendido
FROM detalle_venta
JOIN ventas ON detalle_venta.venta_id = ventas.id
WHERE ventas.estado = 'registrada';
