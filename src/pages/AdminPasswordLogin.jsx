import {Navigate} from 'react-router-dom';
export default function AdminPasswordLogin(){return <Navigate replace to={'/login'+window.location.search}/>;}
