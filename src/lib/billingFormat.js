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
// The conversation cap (spec v3.2): once one conversation reaches the cap (£3 at overage prices), the rest of it is not
// counted, so it cannot use up the monthly allowance. The assistant keeps going; there is no hard stop. This shows what
// the cap protected: the value, and the replies and voice minutes that were not counted (counted is what the allowance
// shows; raw is everything the assistant did). Display only: the figures come from manageBilling.
export function capProtected(item,currency='GBP'){
 const replies=Math.max(0,(Number(item?.raw_replies)||0)-(Number(item?.used_replies)||0)),minutes=Math.max(0,(Number(item?.raw_minutes)||0)-(Number(item?.used_minutes)||0));
 return money(item?.absorbed_value,currency)+' ('+count(replies,2)+' '+(replies===1?'reply':'replies')+' and '+count(minutes,1)+' voice '+(minutes===1?'minute':'minutes')+')';
}
export const cycleLabel=cycle=>cycle==='annual_upfront'?'Annual, paid upfront':'Monthly';
export const errorText=(err,fallback)=>err?.response?.data?.error||fallback;
