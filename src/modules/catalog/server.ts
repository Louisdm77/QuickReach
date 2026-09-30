// Server-only entry point: products and shops.
export {
  archiveProduct,
  finishProductImageUpload,
  getShop,
  listProducts,
  listShops,
  type Product,
  PRODUCT_IMAGES_BUCKET,
  productImageUrl,
  saveProduct,
  setProductSoldOut,
  getShopHours,
  readHours,
  saveShopHours,
  type Shop,
  type ShopSummary,
  startProductImageUpload,
} from "./service";
