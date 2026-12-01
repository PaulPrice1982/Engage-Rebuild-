import {Navigate} from 'react-router-dom';
export default function PilotLogin(){return <Navigate replace to={'/login'+window.location.search}/>;}
