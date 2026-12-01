import {Area,AreaChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
export default function TelemetryChart({data,metric,labelFormatter}){
 return <ResponsiveContainer width="100%" height="100%"><AreaChart data={data}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date" tickFormatter={labelFormatter} tick={{fontSize:11}}/><YAxis allowDecimals={false} tick={{fontSize:11}}/><Tooltip labelFormatter={labelFormatter}/><Area dataKey={metric} stroke="#173f35" fill="#c5d9c2"/></AreaChart></ResponsiveContainer>;
}
