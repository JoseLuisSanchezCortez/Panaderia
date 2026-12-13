const mysql = require('mysql2/promise');

const password = process.env.MYSQL_PASSWORD;

if (!password) {
  console.warn('Falta MYSQL_PASSWORD; la conexión a MySQL no estará disponible.');
}

const database = password
  ? mysql.createPool({
      host: process.env.MYSQL_HOST || '127.0.0.1',
      port: Number(process.env.MYSQL_PORT || 3306),
      user: 'panaderia',
      password,
      database: 'panaderia',
      // Solo para desarrollo local: no se verifica la clave pública de MySQL.
      allowPublicKeyRetrieval: true,
    })
  : null;

module.exports = database;
