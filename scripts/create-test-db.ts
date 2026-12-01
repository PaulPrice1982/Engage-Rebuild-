import {database,closeDatabase} from '../server/runtime/store.ts';
if(process.env.SQL_DATABASE!=='master')throw Error('Run with SQL_DATABASE=master against the disposable CI SQL Server only.');
try{const pool=await database();await pool.request().query("IF DB_ID('EngageTest') IS NULL CREATE DATABASE EngageTest");}finally{await closeDatabase();}
