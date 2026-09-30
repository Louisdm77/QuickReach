// Server-only entry point for ratings and reviews.
export {
  listReviewsForStaff,
  orderRatingState,
  type OrderRatingState,
  rateOrder,
  type RatingSummary,
  setReviewHidden,
  shopRatings,
  shopReviews,
  type ShopReview,
  type StaffReview,
} from "./service";
