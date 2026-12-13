ALTER TABLE ventas
    ADD COLUMN estado ENUM('registrada', 'cancelada') NOT NULL DEFAULT 'registrada';
