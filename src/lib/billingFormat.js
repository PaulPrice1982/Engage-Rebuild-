// v0.7 billing display helpers shared by the dashboard, Charges, Plan and billing and Plans and prices pages.
// Money always shows a currency symbol and two decimals; dates are DD/MM/YYYY.
export const CURRENCY_SYMBOLS={GBP:'£',EUR:'€',USD:'$',AUD:'A$'};
export const CURRENCIES=['GBP','EUR','USD','AUD'];
export function money(amount,currency='GBP'){
 const value=Math.round((Number(amount)||0)*100)/100,symbol=CURRENCY_SYMBOLS[currency]||currency+' ';
 return (value<0?'-':'')+symbol+Math.abs(value).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
}
export const ukDay=day=>typeof day==='string'&&/^\d{4}-\d{2}-\d{2}/.test(day)?day.slice(8,10)+'/'+day.slice(5,7)+'/'+day.slice(0,4):'';
const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
export const monthName=month=>typeof month==='string'&&/^\d{4}-\d{2}$/.test(month)?MONTHS[Number(month.slice(5,7))-1]+' '+month.slice(0,4):'';
// Allowance counts can be fractional once a conversation reaches its cap: replies to 2 decimal places, minutes to 1.
export const count=(value,places=0)=>(Number(value)||0).toLocaleString('en-GB',{maximumFractionDigits:places});
export const cycleLabel=cycle=>cycle==='annual_upfront'?'Annual, paid upfront':'Monthly';
export const errorText=(err,fallback)=>err?.response?.data?.error||fallback;
