// Server-only entry point: customers ordering from businesses.
export {
  acceptOrder,
  becomeCustomer,
  confirmOrderPayment,
  getMyOrder,
  listMyOrders,
  listShopOrders,
  markOrderReady,
  type OrderQuote,
  type OrderStage,
  type OrderView,
  placeOrder,
  quoteOrder,
  rejectOrder,
  resumeOrderPayment,
} from "./marketplace";
export { getMyAddress, type HomeAddress, saveMyAddress } from "./customer-address";
