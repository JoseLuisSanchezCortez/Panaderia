
# Panadería

Este proyecto es un punto de venta para una panadería. Permite administrar
categorías, productos, clientes y ventas, así como consultar las existencias
y ejecutar diez consultas SQL.

Utiliza una API con Node.js y Express, una base de datos MySQL con cinco
tablas relacionadas y contenedores Docker para ejecutar la aplicación.

La [guía de presentación](./presentacion.md) reúne los pasos para explicar y
demostrar el proyecto.

## Modelo entidad-relación

El [diagrama entidad-relación](./modelo-er.md) muestra las cinco tablas, sus
claves y sus relaciones. Puedes abrir el archivo en la vista previa de Markdown
de VS Code; para ver el gráfico necesitas soporte para diagramas Mermaid.

## Iniciar la base de datos

Se necesitan Docker y Docker Compose.

1. Si acabas de descargar el proyecto, crea tu configuración local:

   ```sh
   cp compose.example.yaml compose.yaml
   ```

   Si ya tienes un `compose.yaml` configurado, no lo sobrescribas.
2. Edita `compose.yaml` y sustituye los valores de ejemplo de
   `MYSQL_PASSWORD` y `MYSQL_ROOT_PASSWORD` por contraseñas de uso local.
   No compartas ni subas el archivo con tus contraseñas: `.gitignore` lo
   excluye junto con `node_modules`. El valor de `MYSQL_PASSWORD` se comparte
   con la API mediante `*mysql_password`. Si el puerto 3306 está ocupado,
   cambia el primer `3306` de `127.0.0.1:3306:3306` por otro puerto disponible.
3. Inicia solo MySQL desde esta carpeta:

   ```sh
   docker compose up -d db
   ```

4. Comprueba el estado:

   ```sh
   docker compose ps
   ```

   Cuando aparezca `healthy`, conéctate a la base de datos:

   ```sh
   docker compose exec db mysql -u panaderia -p panaderia
   ```

   Introduce el valor de `MYSQL_PASSWORD` cuando se solicite. Dentro de MySQL,
   usa `SHOW TABLES;` para ver las tablas y `exit` para salir.

Para detener el servicio sin borrar los datos:

```sh
docker compose down
```

Los datos se guardan en un volumen de Docker. La primera vez que se crea,
`database.sql` crea las tablas y `datos_ejemplo.sql` agrega dos categorías,
tres productos y un cliente de ejemplo. Así puedes probar la API sin
registrarlos manualmente. No se crean ventas de ejemplo.

Estos archivos se ejecutan solo al crear el volumen: sus cambios no se
aplican a una base ya existente ni modifican sus datos. Igualmente, cambiar
las contraseñas en `compose.yaml` no modifica las de una base de datos ya
inicializada. No borres el volumen si quieres conservar tus datos.

Si tu base se creó antes de agregar el estado de las ventas, comprueba si la
columna existe con `SHOW COLUMNS FROM ventas LIKE 'estado';`. Si no aparece,
ejecuta una sola vez, desde la carpeta del proyecto:

```sh
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u "$MYSQL_USER" "$MYSQL_DATABASE"' < migracion_estado_ventas.sql
```

La migración conserva los datos y marca las ventas anteriores como registradas.
Una base creada desde el `database.sql` actual ya incluye la columna y no
necesita esta migración.

## Iniciar la API con Docker

Primero crea y configura `compose.yaml` como se explica en «Iniciar la base
de datos». Después, desde esta carpeta, inicia la API y MySQL:

```sh
docker compose up -d --build
docker compose ps
```

Cuando la API y MySQL aparezcan como `healthy`, abre
`http://localhost:3000/conexion` para comprobar la conexión. La API usa la
dirección `db` dentro de la red de Docker y espera a que MySQL esté listo.

## Abrir MySQL en el navegador

Con los servicios iniciados, abre `http://localhost:8080` para usar phpMyAdmin.
Inicia sesión con el usuario `panaderia` y la contraseña de `MYSQL_PASSWORD`
configurada en `compose.yaml`. La interfaz solo es accesible desde esta
computadora.

Puedes iniciar únicamente phpMyAdmin y MySQL con:

```sh
docker compose up -d phpmyadmin
```

Los cambios realizados en phpMyAdmin modifican la base de datos real del
proyecto. Para registrar o modificar ventas, utiliza la API, que también
ajusta las existencias.

Para detener los servicios sin borrar los datos:

```sh
docker compose down
```

## Ejecutar la API con Node.js local

Como alternativa a Docker para la API, puedes ejecutarla directamente con
Node.js y npm. No inicies ambas versiones de la API a la vez: usan el puerto
3000.

```sh
npm install
docker compose up -d db
read -rs -p "Contraseña de MySQL: " MYSQL_PASSWORD
echo
export MYSQL_PASSWORD
npm start
```

Introduce la contraseña de `MYSQL_PASSWORD` configurada en `compose.yaml`;
no se mostrará mientras la escribes. Los comandos `read` y `export` configuran
la contraseña solamente para la terminal actual, sin crear un archivo `.env`.

Abre `http://localhost:3000` para ver el mensaje de prueba y
`http://localhost:3000/conexion` para comprobar la conexión a MySQL. Si
cambiaste el puerto publicado por Docker, ejecuta también
`export MYSQL_PORT=puerto` con el mismo número antes de iniciar la API.
La ruta `http://localhost:3000/productos` muestra los productos en formato
JSON y `http://localhost:3000/categorias` muestra las categorías. Ambas
devuelven una lista vacía si todavía no hay registros. Detén la API con `Ctrl+C`.

## Agregar una categoría

Con la API iniciada, ejecuta en otra terminal:

```sh
curl -X POST http://localhost:3000/categorias \
  -H 'Content-Type: application/json' \
  -d '{"nombre":"Pan dulce"}'
```

El nombre debe tener entre 1 y 100 caracteres. La respuesta incluye el `id`
de la categoría; también puedes consultar las categorías con `GET /categorias`.

## Actualizar una categoría

Sustituye `1` por el identificador de una categoría existente:

```sh
curl -X PUT http://localhost:3000/categorias/1 \
  -H 'Content-Type: application/json' \
  -d '{"nombre":"Panes dulces"}'
```

## Eliminar una categoría

Consulta primero `GET /categorias` y sustituye `1` por el identificador que
quieres eliminar. Esta acción es permanente:

```sh
curl -X DELETE http://localhost:3000/categorias/1
```

No se puede eliminar una categoría mientras tenga productos asociados.

## CRUD de clientes

Con la API iniciada, usa estos comandos en otra terminal. Para consultar
clientes, también puedes abrir `http://localhost:3000/clientes`:

```sh
curl http://localhost:3000/clientes

curl -X POST http://localhost:3000/clientes \
  -H 'Content-Type: application/json' \
  -d '{"nombre":"Cliente de prueba","telefono":"5551234567"}'

curl -X PUT http://localhost:3000/clientes/1 \
  -H 'Content-Type: application/json' \
  -d '{"nombre":"Cliente actualizado","telefono":"5551234567"}'

curl -X DELETE http://localhost:3000/clientes/1
```

Sustituye `1` por el identificador de un cliente existente. El teléfono es
opcional y debe ser texto de hasta 20 caracteres. Al actualizar, si omites
el teléfono o envías `null`, se borra el teléfono anterior. La eliminación es
permanente y se bloquea cuando el cliente tiene ventas registradas.

## Agregar un producto

Primero debe existir una categoría. Consulta su `id` con `GET /categorias` y
úsalo como `categoria_id`. Con la API iniciada, ejecuta en otra terminal
(sustituye `1` por el identificador de tu categoría):

```sh
curl -X POST http://localhost:3000/productos \
  -H 'Content-Type: application/json' \
  -d '{"categoria_id":1,"nombre":"Concha","precio":"15.50","existencias":20}'
```

El precio debe ser mayor que cero y tener hasta dos decimales. Las existencias
son opcionales y comienzan en cero si se omiten.

## Actualizar un producto

Usa `PUT /productos/:id` con el identificador de un producto existente y todos
sus datos, incluidas las existencias. La categoría también debe existir:

```sh
curl -X PUT http://localhost:3000/productos/1 \
  -H 'Content-Type: application/json' \
  -d '{"categoria_id":1,"nombre":"Concha de chocolate","precio":"18.00","existencias":15}'
```

Sustituye los identificadores por los de tu producto y categoría. Puedes
consultar los productos existentes con `GET /productos`.

## Eliminar un producto

Consulta primero `GET /productos` y sustituye `1` por el identificador que
quieres eliminar. Esta acción elimina el producto de forma permanente:

```sh
curl -X DELETE http://localhost:3000/productos/1
```

Si el producto aparece en una venta, la API no permite eliminarlo para
conservar el historial.

## Registrar una venta

Se necesita un cliente y productos existentes con suficientes existencias.
Consulta sus identificadores con `GET /clientes` y `GET /productos`, y
sustituye los identificadores del ejemplo:

```sh
curl -X POST http://localhost:3000/ventas \
  -H 'Content-Type: application/json' \
  -d '{"cliente_id":1,"productos":[{"producto_id":1,"cantidad":2}]}'
```

Cada producto debe aparecer una sola vez y su cantidad debe ser un entero
positivo. Se usa el precio actual de cada producto y la respuesta incluye
el detalle y el total. La venta y el descuento de existencias se guardan
juntos: si hay algún error, no se aplica ninguno de los cambios.

## Consultar las ventas

Con la API iniciada, abre `http://localhost:3000/ventas` o ejecuta:

```sh
curl http://localhost:3000/ventas
curl http://localhost:3000/ventas/1
```

La respuesta incluye cada cliente, la fecha, los productos, el precio de
venta, el total y el estado. Incluye las ventas registradas y las canceladas.
Los nombres de clientes y productos son sus nombres actuales; el precio es
el que se guardó al registrar la venta. Si no hay ventas, devuelve una lista
vacía.

## Actualizar una venta

Sustituye los identificadores por los de una venta registrada, un cliente y
productos existentes:

```sh
curl -X PUT http://localhost:3000/ventas/1 \
  -H 'Content-Type: application/json' \
  -d '{"cliente_id":1,"productos":[{"producto_id":1,"cantidad":3}]}'
```

Envía todos los productos que debe contener la venta. Los omitidos se quitan.
La fecha se conserva y el inventario se ajusta según las cantidades anteriores
y nuevas. Los productos que permanecen conservan su precio original; los
nuevos usan su precio actual. No se pueden editar ventas canceladas. Si no
hay suficientes existencias, no se modifica nada. Si una venta antigua tiene
un mismo producto con distintos precios históricos, no se permite conservarlo
en la edición, para evitar perder información.

## Eliminar una venta

Esta acción **elimina permanentemente** la venta y su detalle:

```sh
curl -X DELETE http://localhost:3000/ventas/1
```

Sustituye `1` por el identificador de la venta. Si estaba registrada, sus
productos regresan al inventario. Si ya estaba cancelada, no se devuelven
otra vez. Si el inventario no puede recibir las piezas, no se elimina.

## Cancelar una venta

Para cancelar una venta, sustituye `1` por su identificador:

```sh
curl -X POST http://localhost:3000/ventas/1/cancelar
```

La venta y su detalle se conservan con estado `cancelada`, y las piezas
vendidas regresan al inventario. Una venta no se puede cancelar dos veces.
Si el inventario no puede recibir las piezas, la cancelación no se realiza.
La cancelación conserva el historial, a diferencia de la eliminación.

## Diez consultas SQL

`consultas.sql` contiene consultas básicas de productos, inventario, ventas y
clientes. Son consultas de lectura: no modifican los datos. Los filtros de
cinco piezas y precio mayor a 20 son ejemplos que puedes cambiar.

1. **Categorías:** muestra el identificador y nombre de cada categoría,
   ordenados por identificador.
2. **Productos:** muestra el identificador, nombre, precio y existencias de
   cada producto.
3. **Inventario bajo:** usa `WHERE existencias <= 5` para mostrar los
   productos con cinco piezas o menos, empezando por los que tienen menos.
4. **Productos por precio:** usa `WHERE precio > 20` para mostrar los
   productos cuyo precio es mayor a 20.
5. **Productos y categorías:** usa `JOIN` para relacionar cada producto con
   el nombre de su categoría mediante `categoria_id`.
6. **Clientes:** muestra el identificador, nombre y teléfono de cada cliente.
7. **Ventas y clientes:** usa `JOIN` para mostrar cada venta registrada con
   su fecha y el nombre del cliente. Excluye las ventas canceladas.
8. **Detalle de ventas:** relaciona detalles, productos y ventas para mostrar
   los productos, cantidades y precios de las ventas registradas.
9. **Cantidad de ventas:** usa `COUNT(*)` para contar las ventas registradas,
   sin incluir las canceladas.
10. **Importe vendido:** usa `SUM(cantidad * precio_unitario)` para sumar
    el importe de los productos en ventas registradas. Si no hay productos
    vendidos en ventas registradas, devuelve `NULL`.

Con MySQL iniciado, ejecútalas desde la carpeta del proyecto:

```sh
docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u "$MYSQL_USER" "$MYSQL_DATABASE"' < consultas.sql
```

Los resultados aparecen en el mismo orden que las consultas del archivo.
Algunas consultas pueden no mostrar filas si aún no existen datos suficientes.
La suma de la consulta 10 devuelve `NULL` cuando todavía no hay productos
vendidos en ventas registradas. Las consultas de ventas excluyen las
canceladas.
Estas consultas se ejecutan directamente en MySQL; no son rutas nuevas de la API.

La conexión está pensada únicamente para desarrollo local: MySQL se publica
en `127.0.0.1` y, entre contenedores, utiliza la red de Docker. El controlador
acepta recuperar su clave pública sin TLS, lo cual no autentica al servidor.
No es seguro para producción; para ese caso se debe configurar TLS con un
certificado confiable.

## Ejecutar las pruebas

```sh
npm test
```

Las pruebas necesitan Docker y crean un MySQL temporal independiente; no
modifican los datos del proyecto. Algunas pruebas provocan errores
intencionales para comprobar cómo responde la API.
