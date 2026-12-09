// Commerce v0.7: the connector interface. A store connector reads the retailer's catalogue, stock and prices and creates,
// reserves, marks paid and cancels orders in the retailer's own store; a payment connector starts and checks payments in
// the retailer's own payment account. Each publishes a capability manifest (PAY-01), shown in the console and used by
// the server to decide what it may offer: a connector without native reservation, for example, never claims to hold stock.
export type CapabilityManifest={
 provider:string;label:string;kind:'store'|'payment';
 catalogue?:boolean;liveStock?:boolean;reservation?:'native'|'none';pendingOrder?:boolean;markPaid?:boolean;
 checkoutHandover?:boolean;orderLookup?:boolean;upsell?:boolean;deliveryQuote?:boolean;
 paymentMethods?:string[];hostedPayment?:boolean;hostedMinExpirySeconds?:number;paymentElement?:boolean;threeDSecure?:boolean;
 webhooks:string[];idempotentCalls:boolean;sandbox:boolean;notes:string[];
};
export type Variant={variant_id:string;product_id:string;title:string;variant_title:string;sku:string;price_minor:number;currency:string;available:number|null;purchasable:boolean;checked_at:string};
// url: the product's page on the retailer's own shop, when the store has one (Shopify: its online store address).
export type Product={product_id:string;title:string;description:string;image_url:string;url?:string;variants:Variant[];related?:string[]};
export type OrderLine={variant_id:string;product_id:string;sku:string;title:string;variant_title:string;quantity:number;unit_price_minor:number};
export type Customer={name:string;email:string;phone?:string;address1:string;address2?:string;city:string;postcode:string;country:string};
// delivery_option: the title of the delivery option this total uses (a Shopify shipping rate title, or the store's own
// delivery line), matched against the business's transit days for a delivery estimate. delivery_options: every option
// the store offered for this basket and address, with its price, so the visitor can choose (2026-12-09).
export type DeliveryOption={title:string;delivery_minor:number;handle?:string};
export type Totals={subtotal_minor:number;delivery_minor:number;tax_minor:number;tax_included:boolean;total_minor:number;currency:string;delivery_label:string;delivery_option?:string;delivery_handle?:string;delivery_rate_minor?:number;delivery_options?:DeliveryOption[]};
export type PendingOrder={store_order_id:string;store_order_number:string;checkout_url?:string;reservation_id?:string;reservation_expires_at?:string;totals?:Totals};
export type StoreOrderStatus={store_order_id:string;order_number:string;confirmed:boolean;paid:boolean;cancelled:boolean;financial_status:string;fulfilment_status:string;tracking:Array<{number:string;url:string;company:string}>;email?:string;total_minor?:number;currency?:string;engage_order_id?:string;created_at?:string};

export interface StoreConnector{
 manifest:CapabilityManifest;
 searchProducts(query:string,limit:number):Promise<Product[]>;
 getVariants(ids:string[]):Promise<Variant[]>;
 related(productId:string):Promise<Product[]>;
 // deliveryOption: the visitor's chosen delivery option title; when it is missing or no longer offered, the first one.
 quote(lines:OrderLine[],customer:Partial<Customer>|null,deliveryOption?:string):Promise<Totals>;
 // The store's own delivery lines, for stores whose options do not depend on the basket (the test store).
 deliveryOptions?():string[];
 createPendingOrder(input:{key:string;engageOrderId:string;lines:OrderLine[];customer:Customer;reserveUntil:string;totals:Totals}):Promise<PendingOrder>;
 reserve(input:{key:string;storeOrderId:string;lines:OrderLine[];reserveUntil:string}):Promise<{reservation_id:string;expires_at:string}>;
 markPaid(input:{key:string;storeOrderId:string;transactionId:string;amountMinor:number;currency:string}):Promise<StoreOrderStatus>;
 cancelPendingOrder(input:{key:string;storeOrderId:string}):Promise<void>;
 getOrder(storeOrderId:string):Promise<StoreOrderStatus|null>;
 lookupOrder(orderNumber:string):Promise<StoreOrderStatus|null>;
 listOrders(sinceIso:string):Promise<StoreOrderStatus[]>;
 // The hosts this store's product pages are on (product links in chat cards are allowed there and nowhere else).
 productHosts?():Promise<string[]>;
}
export type PaymentSession={session_id:string;url?:string;client_secret?:string;publishable_key?:string;expires_at:string};
// paid_at: when the provider says the payment succeeded, where it reports that (used for the delivery estimate).
export type PaymentStatus={session_id:string;status:'open'|'paid'|'unpaid'|'failed'|'expired';transaction_id:string;amount_minor:number;currency:string;engage_order_id:string;paid_at?:string};
export interface PaymentConnector{
 manifest:CapabilityManifest;
 // totals: the consented quote; the payment lines are built from it and its total must equal amountMinor.
 createSession(input:{key:string;engageOrderId:string;amountMinor:number;currency:string;lines:OrderLine[];totals?:Totals;successUrl:string;cancelUrl:string;expiresAt:string;email:string;mode:'hosted'|'element'}):Promise<PaymentSession>;
 getStatus(sessionId:string):Promise<PaymentStatus>;
 expire(sessionId:string):Promise<void>;
 listTransactions(sinceIso:string):Promise<PaymentStatus[]>;
}
// Every webhook, whatever the provider, becomes one of these before it touches an order.
export type CommerceEvent={provider:string;event_id:string;type:'payment.succeeded'|'payment.failed'|'payment.expired'|'order.paid'|'order.cancelled'|'ignored';engage_order_id:string;session_id?:string;transaction_id?:string;store_order_id?:string;order_number?:string;amount_minor?:number;currency?:string;occurred_at:string;reason?:string;paid_at?:string};
export class ConnectorError extends Error{constructor(message:string,public retryable=true,public code='unavailable'){super(message);}}
// Bounded calls: a slow provider never holds a visitor's reply open. TECH-04.
export const CALL_TIMEOUT_MS=8000;
