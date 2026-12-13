# Guía para presentar el proyecto de panadería

## 1. Introducción

Puedes comenzar diciendo:

> Este proyecto es una API para un punto de venta de panadería. Permite
> administrar categorías, productos, clientes y ventas.
> Usa MySQL, Node.js, Express y Docker.

## 2. Mostrar los contenedores

Primero configura `compose.yaml` como se indica en el [README](./README.md).
En una terminal, dentro de la carpeta del proyecto:

```sh
docker compose up -d --build
docker compose ps
```

Explica que hay dos servicios:

- `db`: ejecuta MySQL.
- `api`: ejecuta la API con Node.js y Express.

Cuando ambos aparezcan como `healthy`, abre
<http://localhost:3000/conexion>. La respuesta confirma que la API puede
conectarse a MySQL. Los datos se conservan en un volumen de Docker.

## 3. Explicar el modelo entidad-relación

Abre el [modelo entidad-relación](./modelo-er.md) en la vista previa de
Markdown con soporte para Mermaid.

| Tabla | Función |
|---|---|
| `categorias` | Clasifica los productos |
| `productos` | Guarda el precio y las existencias |
| `clientes` | Guarda los datos de los compradores |
| `ventas` | Guarda el cliente, la fecha y el estado de cada venta |
| `detalle_venta` | Guarda los productos, cantidades y precios de la venta |

Explica que una **clave primaria** identifica un registro y una **clave
foránea** lo relaciona con otra tabla. Por ejemplo, `categoria_id` relaciona
un producto con su categoría. El detalle relaciona una venta con sus
productos y conserva el precio al momento de la compra.

## 4. Demostrar el CRUD

CRUD significa **crear, consultar, actualizar y eliminar**. Puedes demostrarlo
con una categoría de prueba:

```sh
# Consultar categorías
curl http://localhost:3000/categorias

# Crear una categoría de demostración
curl -X POST http://localhost:3000/categorias \
  -H 'Content-Type: application/json' \
  -d '{"nombre":"Categoría de demostración"}'
```

La respuesta de creación incluye un `id`. Sustituye `ID` en los siguientes
comandos **solo por el identificador de esa categoría de demostración**:

```sh
# Actualizar la categoría de demostración
curl -X PUT http://localhost:3000/categorias/ID \
  -H 'Content-Type: application/json' \
  -d '{"nombre":"Categoría actualizada"}'

# Consultar el resultado
curl http://localhost:3000/categorias

# Eliminar la categoría de demostración
curl -X DELETE http://localhost:3000/categorias/ID
```

La eliminación es permanente. Una categoría con productos asociados no se
puede eliminar. También hay CRUD para productos, clientes y ventas.

## 5. Mostrar las ventas

Puedes mostrar las ventas ya registradas y las existencias actuales sin
modificar datos:

```sh
curl http://localhost:3000/ventas
curl http://localhost:3000/productos
```

Explica que, al registrar una venta, la API comprueba las existencias, guarda
la venta con su detalle y descuenta las piezas. Todo se realiza en una sola
transacción: si falla, no se aplican los cambios.

Una venta registrada también puede editarse: se ajustan las existencias y se
conserva el precio original de los productos que permanecen. Al eliminarla
se devuelve el inventario y se borra el historial permanentemente. La
cancelación es diferente: devuelve las piezas, pero conserva la venta.
Una venta cancelada no se puede editar, y eliminarla no devuelve las piezas
otra vez. Los comandos del CRUD y de cancelación están en el
[README](./README.md).

## 6. Mostrar las diez consultas

Abre [consultas.sql](./consultas.sql). Las consultas muestran:

1. Las categorías.
2. Los productos.
3. Los productos con cinco piezas o menos.
4. Los productos con precio mayor a 20.
5. Los productos y sus categorías.
6. Los clientes.
7. Las ventas registradas y sus clientes.
8. Los productos incluidos en ventas registradas.
9. La cantidad de ventas registradas.
10. El importe total de los productos vendidos en ventas registradas.

Para ejecutarlas todas:

```sh
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u "$MYSQL_USER" "$MYSQL_DATABASE"' < consultas.sql
```

Los resultados aparecen en el mismo orden del archivo. Algunas consultas
pueden no mostrar filas si no hay datos que cumplan el filtro; la suma
devuelve `NULL` si no hay productos vendidos en ventas registradas.

## 7. Mostrar las pruebas

Si tienes Node.js y npm instalados, ejecuta:

```sh
npm test
```

Las pruebas usan una base de datos temporal, independiente de tus datos.
Algunas provocan errores intencionalmente para comprobar que la API los
maneja y que se revierten los cambios.

## Cierre

> El proyecto relaciona cinco tablas, utiliza una API web y dos contenedores,
> incluye operaciones CRUD y permite ejecutar diez consultas SQL.

Antes de compartir el proyecto, no incluyas contraseñas reales ni muestres
datos personales de clientes.
