import {Area,AreaChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
// Detent amber line on a light amber fill (the green chart from the old theme is retired).
export default function TelemetryChart({data,metric,labelFormatter}){
 return <ResponsiveContainer width="100%" height="100%"><AreaChart data={data}><CartesianGrid strokeDasharray="3 3" stroke="#dce3ea" vertical={false}/><XAxis dataKey="date" tickFormatter={labelFormatter} tick={{fontSize:11,fill:'#52657b'}} stroke="#c3cfdb"/><YAxis allowDecimals={false} tick={{fontSize:11,fill:'#52657b'}} stroke="#c3cfdb"/><Tooltip labelFormatter={labelFormatter} cursor={{stroke:'#f4a23b',strokeOpacity:.4}}/><Area type="monotone" dataKey={metric} stroke="#f4a23b" strokeWidth={2.5} fill="#f4a23b" fillOpacity={0.14} activeDot={{r:4,fill:'#f4a23b',stroke:'#0e1b2a'}}/></AreaChart></ResponsiveContainer>;
}
