# Modelo entidad-relación: panadería

```mermaid
erDiagram
    categorias ||--o{ productos : agrupa
    clientes ||--o{ ventas : realiza
    ventas ||--o{ detalle_venta : contiene
    productos ||--o{ detalle_venta : aparece_en

    categorias {
        int id PK
        varchar nombre "100 caracteres"
    }

    productos {
        int id PK
        int categoria_id FK
        varchar nombre "100 caracteres"
        decimal precio "10 dígitos, 2 decimales"
        int existencias
    }

    clientes {
        int id PK
        varchar nombre "100 caracteres"
        varchar telefono "20 caracteres, opcional"
    }

    ventas {
        int id PK
        int cliente_id FK
        datetime fecha
        enum estado "registrada o cancelada"
    }

    detalle_venta {
        int id PK
        int venta_id FK
        int producto_id FK
        int cantidad
        decimal precio_unitario "10 dígitos, 2 decimales"
    }
```

## Cómo leer el diagrama

- **PK**: clave primaria; identifica cada registro de una tabla.
- **FK**: clave foránea; relaciona una tabla con otra.
- `||` significa «exactamente uno» y `o{` significa «cero o muchos».

## Relaciones

1. Una categoría puede tener muchos productos. Cada producto pertenece a una
   categoría mediante `productos.categoria_id`.
2. Un cliente puede tener muchas ventas. Cada venta pertenece a un cliente
   mediante `ventas.cliente_id`.
3. Una venta puede tener varios detalles. Cada detalle pertenece a una venta
   mediante `detalle_venta.venta_id`.
4. Un producto puede aparecer en varios detalles. Cada detalle corresponde a
   un producto mediante `detalle_venta.producto_id`.

El detalle guarda la cantidad y el precio del producto al momento de la
venta. El total se calcula a partir de esos datos. La base de datos permite
una venta sin detalles, pero la API exige al menos un producto al registrarla.
Una venta cancelada conserva su detalle y tiene el estado `cancelada`.

El esquema completo, incluidas las restricciones de los campos, está en
[`database.sql`](./database.sql).
