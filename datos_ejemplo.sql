INSERT INTO categorias (id, nombre) VALUES
  (1, 'Pan dulce'),
  (2, 'Pan salado');

INSERT INTO productos (categoria_id, nombre, precio, existencias) VALUES
  (1, 'Concha', 15.50, 20),
  (1, 'Cuerno', 18.00, 15),
  (2, 'Bolillo', 5.00, 30);

INSERT INTO clientes (nombre) VALUES
  ('Cliente de ejemplo');
