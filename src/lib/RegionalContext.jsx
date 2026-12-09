import {createContext,useContext} from 'react';
import {formatDate,formatDateTime,formatZonedDateTime,formatBookingTime} from './format';
export const RegionalContext=createContext({});
export function useRegionalFormat(){const prefs=useContext(RegionalContext);return {formatDate:value=>formatDate(value,prefs),formatDateTime:value=>formatDateTime(value,prefs),formatZonedDateTime:value=>formatZonedDateTime(value,prefs),formatBookingTime:(value,zone)=>formatBookingTime(value,zone,prefs)};}
