import { useEffect, createContext, useContext, useCallback, type ReactNode } from 'react';
import { hasThai, localizedPath } from '@/lib/locale';
import { THAI_PHRASES } from '@/lib/thaiPhrases';

export type Locale = 'en' | 'th';

const translations: Record<Locale, Record<string, string>> = {
  en: {
    // Nav
    shop: 'Shop',
    guide: 'Ginger Guide',
    story: 'Our Story',
    ourStory: 'Our Story',
    business: 'For Business',
    findUs: 'Find Us',
    blog: 'Ginger Guide',
    faq: 'FAQ',
    wholesale: 'For Business',
    myOrders: 'My Orders',
    trackOrder: 'Track Order',
    manageSubscription: 'Manage Subscription',
    shipping: 'Shipping',
    returns: 'Returns',
    privacy: 'Privacy',
    terms: 'Terms',
    contact: 'Contact Us',
    company: 'Company',
    support: 'Support',
    language: 'Language',
    english: 'English',
    thai: 'ไทย',
    skipToContent: 'Skip to content',
    menu: 'Menu',
    closeMenu: 'Close menu',
    dismissBanner: 'Dismiss announcement',

    // Homepage guide module + footer guide column
    guidesLabel: 'From the kitchen',
    guidesTitle: 'Read before you pour.',
    guidesSub: 'Recipes, pairings and the small things that make a bottle taste better.',
    guidesCta: 'All guides',
    guidesRead: 'Read the guide',
    popularGuides: 'Popular guides',
    guideBack: 'Back to the guide',
    guideReadTime: '{n} read',
    guideBy: 'By {n}',
    guideReferences: 'References & further reading',
    guideMore: 'Keep reading',
    guideTags: 'Tags',
    catAll: 'All',
    catRecipe: 'Recipe',
    catDrinks: 'Drinks',
    catCulture: 'Culture',
    catGuide: 'Guide',

    // Cart
    cart: 'Cart',
    cartCountOne: '{count} item in cart',
    cartCountMany: '{count} items in cart',
    addToCart: 'Add to Cart',
    addShort: 'Add',
    added: 'Added',
    addedToCartToast: '{name} added to cart',
    subscribeSave: 'Subscribe & Save',
    checkoutOffline: 'Check your connection and try checkout again.',
    checkout: 'Checkout',
    splitTitle: 'Two separate payments',
    splitFirst: '1. One-time items · ฿{amount} with standard delivery',
    splitSecond: '2. Subscription · ฿{amount} per delivery before discounts',
    splitNote: 'After paying for the first order, complete the subscription separately on the confirmation page.',
    firstSubtotal: 'One-time subtotal',
    firstCheckout: 'Pay for one-time items',
    subtotal: 'Subtotal',
    shippingAtCheckout: 'Shipping calculated at checkout',
    buyNow: 'Buy now',
    orderOnLine: 'Order on LINE',
    buyNowLoading: 'Taking you to checkout…',
    checkoutFailed: 'Could not start checkout. Please try again.',
    reassureShipping: 'Free shipping over ฿{free}, otherwise ฿{fee} flat. Dispatched Monday to Thursday.',
    reassurePay: 'Pay by card or PromptPay. Cold-chain delivery is available at checkout.',
    reassureDamage: 'Arrived damaged or wrong? Tell us within 24 hours and we will replace it or refund you.',
    lineChat: 'Chat with us on LINE',
    shopValueLine: 'Fresh Thai ginger, real lime, low sugar. Free shipping over ฿500.',
    continueShopping: 'Continue Shopping',
    yourCart: 'Your Cart',
    cartEmpty: 'Your cart is empty',
    startShopping: 'Start shopping',
    freeShippingOver: 'Free shipping on orders over ฿500',
    freeShippingUnlocked: 'You unlocked free shipping',
    freeShippingAddMore: 'Add {n} more for free shipping',
    free: 'Free',
    total: 'Total',

    // Cart drawer — everything the drawer renders, so no copy is hardcoded
    // in the component and the whole drawer translates.
    closeCart: 'Close cart',
    viewProduct: 'View {name}',
    removeFromCart: 'Remove {name} from cart',
    decreaseQty: 'Decrease quantity of {name}',
    increaseQty: 'Increase quantity of {name}',
    multiBuyDeal: 'Multi-buy deal',
    orderDiscount: 'Discount',
    appliedAtCheckout: 'Applied automatically at checkout. Estimated total {amount}, before shipping.',
    dealUpsell: 'Add 1 more {product}, unlock a deal and save {amount}.',
    addOne: '+ Add',
    promoCodeApplied: 'Code {code}',
    promoYourDiscount: 'Your discount, applied',
    promoFreeDelivery: '= free delivery',
    checkoutCancelled: 'Checkout not finished',
    checkoutCancelledBody: 'Nothing was charged. Tap Buy now whenever you are ready.',
    checkoutCancelledCart: 'Nothing was charged. Your cart is still here.',
    promoPercentOff: ' ({n}% off)',
    standardDelivery: 'Standard delivery',
    deliveryFee: 'delivery',
    perDeliveryIncluded: '{amount} per delivery, delivery included',
    referralApplied: 'Referral code {code} applied',
    change: 'Change',
    referralCode: 'Referral code',
    done: 'Done',
    haveReferral: 'Have a referral code?',
    orderNoteLabel: 'Order note / gift message',
    orderNotePlaceholder: 'Any special instructions or a gift message…',
    notePreview: 'Note: "{note}"',
    addNote: 'Add a note or gift message',
    redirecting: 'Redirecting…',
    shareCartTitle: 'Copy a shareable link to this cart',
    shareCart: 'Share cart',
    shareCopied: 'Cart link copied to clipboard! Valid for 7 days.',
    shareFailed: 'Could not generate share link. Please try again.',
    removedItem: 'Removed {name}',
    undo: 'Undo',
    genericError: 'Something went wrong. Please try again.',
    inAppBrowserHint: 'Trouble checking out? Tap ••• and choose "Open in browser".',
    checkoutErrorMixedIntervals: 'Those subscriptions bill on different schedules. Please check out one schedule at a time.',
    checkoutErrorMixedTypes: 'One-time items and subscriptions have to be paid for separately.',
    checkoutErrorCod: 'Subscriptions need card payment. Cash on delivery is only for one-time orders.',
    checkoutErrorUnavailable: 'Something in your cart is no longer available. Please remove it and try again.',
    checkoutErrorRateLimited: 'Too many attempts. Please wait a minute and try again.',
    giftToggle: 'This is a gift',
    giftRecipientName: 'Recipient name',
    giftRecipientEmail: 'Recipient email',
    giftMessage: 'Gift message',
    giftMessageOptional: 'Gift message (optional)',
    giftEmailInvalid: "That recipient email doesn't look right. Please check it.",
    quantityLabel: 'Quantity',

    // Delivery estimate. `{date}` is formatted per locale, so Thai gets Thai
    // weekdays and months rather than an English date inside Thai copy.
    deliverByNow: 'Order now for delivery by {date}',
    deliverByWithin: 'Order within {n} for delivery by {date}',
    durationHours: '{h}h {m}m',
    durationMinutes: '{m}m',

    // Product status
    inStock: 'In Stock',
    lowStock: 'Low Stock',
    outOfStock: 'Out of Stock',

    // Shop
    shopNow: 'Shop Now',
    shopLabel: 'THE SHOP',
    shopTitle: 'Pick your ginger.',
    shopSub: 'Two drinks, one obsession. Grab a bottle or stock the fridge. Multi-buy deals apply automatically in your cart.',
    shopTabDrinks: 'Drinks',
    shopTabEquipment: 'Brewing Equipment',
    mixMatchTitle: 'Mix & match',
    mixMatchSub: "Can't pick? Don't.",
    packSize: 'Pack size',
    reviewsCount: '{n} reviews',
    perBottle: '/ bottle',
    youSave: 'Save',
    freeDelivery: 'Free delivery',
    cartEmailLabel: 'Email for your receipt (optional)',
    cartEmailPlaceholder: 'you@example.com',
    bottles: 'bottles',
    bottle: 'bottle',
    viewDetails: 'View details',
    subscribeStrip: 'Never run dry. Subscribe to Ginger Fizz and get it delivered weekly, fortnightly or monthly.',
    subscribeStripCta: 'Set up a subscription',
    purchaseOptions: 'Purchase Options',
    oneTime: 'One-time',
    perWeek: 'Per week',
    everyTwoWeeks: 'Every 2 weeks',
    perMonth: 'Per month',
    savePercent: 'Save {percent}%',
    subscribeAndSave: 'Subscribe & Save',
    deliveredEvery: 'Delivered {plan}, never run out',
    pauseAnytime: 'Pause or cancel anytime',
    subscribeNudge: 'with a subscription — pick a plan above',

    // Order
    orderSuccess: 'Thank You!',
    orderConfirmed: 'Your order has been confirmed.',
    whatsNext: "What's Next?",
    preparingOrder: "We're preparing your order. You'll receive tracking details once it ships.",
    orderShipped: 'Your Order Has Shipped',

    // Hero
    heroBadge: 'Real ginger · Made in Thailand',
    heroHeadline1: 'Think Ginger.',
    heroHeadline2: 'Drink Different.',
    heroSub: 'A new way to enjoy ginger. Bold flavour, real ingredients, made in Thailand. Ginger with character, refreshment with a kick.',
    heroCtaShop: 'Shop the drinks',
    heroCtaStory: 'How to drink it',
    heroTrust1: 'Fresh Thai ginger',
    heroTrust2: 'Real lime',
    heroTrust3: 'Low sugar',
    heroPerks: 'Free shipping over ฿500 · Cards & PromptPay · Delivered across Thailand',
    tickerExtra1: 'Made in Thailand',
    tickerExtra2: 'Best served ice cold',

    // Lineup
    lineupLabel: 'MEET THE LINEUP',
    lineupTitle: 'Two ways to drink ginger.',
    fizzName: 'Ginger Fizz',
    fizzThai: 'น้ำขิงซ่า',
    fizzTagline: 'Sparkling. Bright. A proper kick.',
    fizzDesc: 'Fresh Thai ginger and real lime with a sharp, lively sparkle. Low in sugar, big on bite. Crack one ice cold on a hot afternoon.',
    teaName: 'Ginger Tea',
    teaThai: 'ชาขิง · Thai Spice',
    teaTagline: 'Slow-simmered. Warm spice. Smooth.',
    teaDesc: 'Real ginger, slowly simmered with lemongrass, lime and Thai spices. Rich, rounded and still. Brilliant over ice, just as good warmed up on a rainy-season evening.',
    tasteKick: 'Ginger kick',
    tasteSweet: 'Sweetness',
    tasteFizz: 'Fizz',
    tasteSpice: 'Spice',
    tasteCitrus: 'Citrus',
    from: 'From',
    shopFizz: 'Shop Ginger Fizz',
    shopTea: 'Shop Ginger Tea',

    // Manifesto
    manifestoLabel: 'WHY GINGERBROS',
    manifestoTitle: 'Not your ordinary ginger drink.',
    manifestoBody: "Ginger deserves more than a spot in the kitchen cabinet or a sachet at the back of the drawer. We make ginger drinks you actually want to reach for: cold, bold, real, and good enough to share. Ginger, reimagined. One great drink at a time.",
    pillar1Title: 'Ginger first',
    pillar1Desc: 'Ginger is the hero, never the supporting act. You will taste it.',
    pillar2Title: 'Taste before everything',
    pillar2Desc: "We lead with flavour. If it isn't delicious, it doesn't ship.",
    pillar3Title: 'Thai roots, modern pour',
    pillar3Desc: 'Fresh Thai ginger and local ingredients, made in Thailand for right now.',
    manifestoCta: 'Read our story',
    manifestoSticker: 'Best served cold',

    // The GingerBros Way
    wayLabel: 'THE GINGERBROS WAY',
    wayTitle: 'Four ways to get your kick.',
    way1Title: 'Pour it cold',
    way1Desc: 'Fridge-cold bottle, glass full of ice. That is the whole recipe.',
    way2Title: 'Pair it with food',
    way2Desc: 'Som tam, gai yang, khao man gai. Ginger cuts through all of it.',
    way3Title: 'Mix it your way',
    way3Desc: 'Mocktails, highballs, a splash over iced tea. Go wild.',
    way4Title: 'Share the kick',
    way4Desc: 'Better with friends. Bring the six-pack.',
    wayCta: 'Explore the Ginger Guide',

    // Bundles
    bundlesLabel: 'STOCK THE FRIDGE',
    bundlesTitle: 'More bottles, better price.',
    bundlesSub: 'Deals apply automatically in your cart. Mix Fizz and Tea however you like.',

    // Reviews
    reviewsLabel: 'THE VERDICT',
    reviewsTitle: 'People are talking.',
    pairsWith: 'Pairs with',

    // Business teaser
    businessLabel: 'FOR CAFÉS, BARS & RESTAURANTS',
    businessTitle: 'Put GingerBros on your menu.',
    businessSub: 'Join the Signature Serve programme: free samples, a recipe card, menu copy and wholesale pricing. Your guests get something new. You get the drink people ask about.',
    businessCta: 'Become a stockist',

    // Story (also the /story page)
    storyLabel: 'OUR STORY',
    storyTitle: 'Rooted in ginger. Made for today.',
    storyPara1: "GingerBros started with a simple question: why does ginger in Thailand still taste like a home remedy? It's in almost every kitchen, yet the drinks made from it are sachets, hot cups and herbal-shop bottles. We wanted ginger that tastes like now. Cold, bright, and a little bit loud.",
    storyPara2: "Thailand grows a huge amount of ginger, yet most of it leaves the country and becomes someone else's product. We'd rather Thai ginger had its moment at home. So we start with fresh Thai ginger, keep the recipe honest (real ginger, real lime, not much sugar) and make every bottle in Thailand.",
    storyPara3: "We're not here to sell you a remedy. We're here to make ginger the drink you grab with friends, with dinner, on a hot afternoon. Think ginger. Drink different.",
    storyCtaProcess: 'Shop the drinks',

    // Newsletter
    newsletterTitle: 'First Access',
    newsletterSub: 'New drops, restocks, and exclusive offers, before anyone else.',
    newsletterVerifyHint: 'Verify your email. Get 10% off your first order.',
    newsletterEmailPlaceholder: 'Enter your email',
    newsletterSubscribeBtn: 'Subscribe',
    newsletterSubscribingBtn: 'Sending…',
    newsletterNoSpam: 'No spam. Unsubscribe any time.',
    newsletterCheckInbox: 'Check your inbox',
    newsletterCodeSentTo: 'We sent a 6-digit code to',
    newsletterClaimBtn: 'Claim my 10% off →',
    newsletterVerifyingBtn: 'Verifying…',
    newsletterResendIn: 'Resend in',
    newsletterResend: 'Resend code',
    newsletterResendSent: 'New code sent. Check your inbox.',
    catalogErrorTitle: 'We couldn\'t load this page',
    catalogErrorBody: 'Our shop catalogue didn\'t arrive. This is on us, not on your connection — please try again.',
    catalogRetry: 'Try again',
    newsletterDoneTitle: 'Your discount is on its way.',
    newsletterDoneSub: 'Check your inbox for your 10% off code. It\'s valid for 24 hours.',
    newsletterCodeTitle: 'Here is your 10% off code',
    newsletterCodeSub: 'We couldn\'t email it, so copy it now. It\'s applied at checkout and valid for 24 hours.',

    // Footer
    footerBrandBlurb: 'Real ginger drinks, made in Thailand. Fresh Thai ginger, real lime, low sugar. Think ginger. Drink different.',
    footerCopyright: 'All rights reserved.',
  },

  th: {
    // Phrase keys: English sentence → Thai (src/lib/thaiPhrases.ts).
    // Explicit keys below win when both exist.
    ...THAI_PHRASES,

    // Nav
    shop: 'ร้านค้า',
    guide: 'คู่มือขิง',
    story: 'เรื่องราวของเรา',
    ourStory: 'เรื่องราวของเรา',
    business: 'สำหรับธุรกิจ',
    findUs: 'ซื้อได้ที่ไหน',
    blog: 'คู่มือขิง',
    faq: 'คำถามที่พบบ่อย',
    wholesale: 'สำหรับธุรกิจ',
    myOrders: 'คำสั่งซื้อของฉัน',
    trackOrder: 'ติดตามคำสั่งซื้อ',
    manageSubscription: 'จัดการการสมัครสมาชิก',
    shipping: 'การจัดส่ง',
    returns: 'การคืนสินค้า',
    privacy: 'ความเป็นส่วนตัว',
    terms: 'ข้อกำหนด',
    contact: 'ติดต่อเรา',
    company: 'บริษัท',
    support: 'ช่วยเหลือ',
    language: 'ภาษา',
    english: 'English',
    thai: 'ไทย',
    skipToContent: 'ข้ามไปยังเนื้อหา',
    menu: 'เมนู',
    closeMenu: 'ปิดเมนู',
    dismissBanner: 'ปิดประกาศ',

    // Homepage guide module + footer guide column
    guidesLabel: 'จากห้องครัวของเรา',
    guidesTitle: 'อ่านก่อนริน',
    guidesSub: 'สูตรอาหาร การจับคู่ และเรื่องเล็ก ๆ ที่ทำให้ทุกขวดอร่อยขึ้น',
    guidesCta: 'คู่มือทั้งหมด',
    guidesRead: 'อ่านบทความ',
    popularGuides: 'คู่มือยอดนิยม',
    guideBack: 'กลับไปหน้าคู่มือ',
    guideReadTime: 'อ่าน {n}',
    guideBy: 'โดย {n}',
    guideReferences: 'แหล่งอ้างอิงและอ่านเพิ่มเติม',
    guideMore: 'อ่านต่อ',
    guideTags: 'แท็ก',
    catAll: 'ทั้งหมด',
    catRecipe: 'สูตรอาหาร',
    catDrinks: 'เครื่องดื่ม',
    catCulture: 'วัฒนธรรม',
    catGuide: 'คู่มือ',

    // Cart
    cart: 'ตะกร้า',
    cartCountOne: '{count} ชิ้นในตะกร้า',
    cartCountMany: '{count} ชิ้นในตะกร้า',
    addToCart: 'ใส่ตะกร้า',
    addShort: 'ใส่ตะกร้า',
    added: 'เพิ่มแล้ว',
    addedToCartToast: 'เพิ่ม {name} ลงตะกร้าแล้ว',
    subscribeSave: 'สมัครสมาชิกและประหยัด',
    checkoutOffline: 'ตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วลองชำระเงินอีกครั้ง',
    checkout: 'ชำระเงิน',
    splitTitle: 'ชำระเงินแยก 2 ครั้ง',
    splitFirst: '1. สินค้าซื้อครั้งเดียว · ฿{amount} รวมค่าจัดส่งมาตรฐาน',
    splitSecond: '2. สมาชิกรายงวด · ฿{amount} ต่อรอบ ก่อนหักส่วนลด',
    splitNote: 'เมื่อชำระครั้งแรกแล้ว กรุณาสมัครและชำระค่าสมาชิกแยกในหน้ายืนยันคำสั่งซื้อ',
    firstSubtotal: 'ยอดสินค้าซื้อครั้งเดียว',
    firstCheckout: 'ชำระค่าสินค้าซื้อครั้งเดียว',
    subtotal: 'ยอดรวม',
    shippingAtCheckout: 'ค่าจัดส่งคำนวณที่หน้าชำระเงิน',
    buyNow: 'ซื้อเลย',
    orderOnLine: 'สั่งทาง LINE',
    buyNowLoading: 'กำลังไปหน้าชำระเงิน…',
    checkoutFailed: 'เริ่มการชำระเงินไม่สำเร็จ กรุณาลองอีกครั้ง',
    reassureShipping: 'ส่งฟรีเมื่อสั่งครบ ฿{free} ไม่ถึงคิดค่าส่ง ฿{fee} จัดส่งวันจันทร์–พฤหัสบดี',
    reassurePay: 'จ่ายด้วยบัตรหรือพร้อมเพย์ เลือกจัดส่งแบบแช่เย็นได้ตอนชำระเงิน',
    reassureDamage: 'ได้รับของเสียหายหรือไม่ถูกต้อง แจ้งเราภายใน 24 ชม. เราเปลี่ยนให้หรือคืนเงิน',
    lineChat: 'แชทกับเราทาง LINE',
    shopValueLine: 'ขิงไทยสด มะนาวแท้ หวานน้อย สั่งครบ ฿500 ส่งฟรี',
    continueShopping: 'เลือกซื้อสินค้าต่อ',
    yourCart: 'ตะกร้าสินค้า',
    cartEmpty: 'ตะกร้าของคุณว่างเปล่า',
    startShopping: 'เริ่มช้อปปิ้ง',
    freeShippingOver: 'จัดส่งฟรีสำหรับคำสั่งซื้อเกิน ฿500',
    freeShippingUnlocked: 'คุณได้รับสิทธิ์จัดส่งฟรี',
    freeShippingAddMore: 'เพิ่มอีก {n} เพื่อรับสิทธิ์จัดส่งฟรี',
    free: 'ฟรี',
    total: 'ยอดชำระ',

    // Cart drawer (Thai)
    closeCart: 'ปิดตะกร้า',
    viewProduct: 'ดู {name}',
    removeFromCart: 'ลบ {name} ออกจากตะกร้า',
    decreaseQty: 'ลดจำนวน {name}',
    increaseQty: 'เพิ่มจำนวน {name}',
    multiBuyDeal: 'ส่วนลดซื้อหลายชิ้น',
    orderDiscount: 'ส่วนลด',
    appliedAtCheckout: 'หักส่วนลดอัตโนมัติเมื่อชำระเงิน ยอดประมาณ {amount} ก่อนค่าจัดส่ง',
    dealUpsell: 'เพิ่ม {product} อีก 1 ขวด รับส่วนลด {amount}',
    addOne: '+ เพิ่ม',
    promoCodeApplied: 'โค้ด {code}',
    promoYourDiscount: 'ส่วนลดสำหรับคุณ ใช้ให้แล้ว',
    promoFreeDelivery: '= ส่งฟรี',
    checkoutCancelled: 'ยังไม่ได้ชำระเงิน',
    checkoutCancelledBody: 'ยังไม่มีการตัดเงิน กดซื้อเลยได้ทุกเมื่อที่พร้อม',
    checkoutCancelledCart: 'ยังไม่มีการตัดเงิน สินค้ายังอยู่ในตะกร้า',
    promoPercentOff: ' (ลด {n}%)',
    standardDelivery: 'จัดส่งมาตรฐาน',
    deliveryFee: 'ค่าส่ง',
    perDeliveryIncluded: '{amount} ต่อการจัดส่ง รวมค่าส่งแล้ว',
    referralApplied: 'ใช้โค้ดแนะนำ {code} แล้ว',
    change: 'เปลี่ยน',
    referralCode: 'โค้ดแนะนำ',
    done: 'เสร็จสิ้น',
    haveReferral: 'มีโค้ดแนะนำ?',
    orderNoteLabel: 'หมายเหตุ / ข้อความของขวัญ',
    orderNotePlaceholder: 'คำแนะนำพิเศษ หรือข้อความของขวัญ…',
    notePreview: 'หมายเหตุ: "{note}"',
    addNote: 'เพิ่มหมายเหตุหรือข้อความของขวัญ',
    redirecting: 'กำลังไปหน้าชำระเงิน…',
    shareCartTitle: 'คัดลอกลิงก์สำหรับแชร์ตะกร้านี้',
    shareCart: 'แชร์ตะกร้า',
    shareCopied: 'คัดลอกลิงก์ตะกร้าแล้ว ใช้ได้ 7 วัน',
    shareFailed: 'สร้างลิงก์แชร์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
    removedItem: 'ลบ {name} แล้ว',
    undo: 'เลิกทำ',
    genericError: 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง',
    inAppBrowserHint: 'ชำระเงินไม่สำเร็จ? แตะ ••• แล้วเลือก "เปิดในเบราว์เซอร์"',
    checkoutErrorMixedIntervals: 'การสมัครรับในตะกร้าคิดเงินคนละรอบ กรุณาชำระแยกรอบ',
    checkoutErrorMixedTypes: 'สินค้าซื้อครั้งเดียวและการสมัครรับต้องชำระแยกกัน',
    checkoutErrorCod: 'การสมัครรับต้องชำระด้วยบัตรเท่านั้น เก็บเงินปลายทางใช้ได้กับสินค้าซื้อครั้งเดียว',
    checkoutErrorUnavailable: 'มีสินค้าในตะกร้าที่ไม่พร้อมขายแล้ว กรุณาลบออกแล้วลองใหม่',
    checkoutErrorRateLimited: 'ทำรายการบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่',
    giftToggle: 'นี่คือของขวัญ',
    giftRecipientName: 'ชื่อผู้รับ',
    giftRecipientEmail: 'อีเมลผู้รับ',
    giftMessage: 'ข้อความของขวัญ',
    giftMessageOptional: 'ข้อความของขวัญ (ไม่บังคับ)',
    giftEmailInvalid: 'อีเมลผู้รับไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง',
    quantityLabel: 'จำนวน',

    // Delivery estimate (Thai)
    deliverByNow: 'สั่งเลย รับของภายใน {date}',
    deliverByWithin: 'สั่งภายใน {n} รับของภายใน {date}',
    durationHours: '{h} ชม. {m} น.',
    durationMinutes: '{m} น.',

    // Product status
    inStock: 'มีสินค้า',
    lowStock: 'สินค้าใกล้หมด',
    outOfStock: 'สินค้าหมด',

    // Shop
    shopNow: 'ช้อปเลย',
    shopLabel: 'ร้านค้า',
    shopTitle: 'เลือกขิงของคุณ',
    shopSub: 'สองเครื่องดื่ม หนึ่งความหลงใหล จะหยิบขวดเดียวหรือตุนเต็มตู้ก็ได้ ส่วนลดซื้อหลายขวดคิดให้อัตโนมัติในตะกร้า',
    shopTabDrinks: 'เครื่องดื่ม',
    shopTabEquipment: 'อุปกรณ์ทำเบียร์',
    mixMatchTitle: 'มิกซ์แอนด์แมตช์',
    mixMatchSub: 'เลือกไม่ได้? เอาทั้งคู่',
    packSize: 'จำนวนขวด',
    reviewsCount: 'รีวิว {n} รายการ',
    perBottle: '/ ขวด',
    youSave: 'ประหยัด',
    freeDelivery: 'ส่งฟรี',
    cartEmailLabel: 'อีเมลสำหรับใบเสร็จ (ไม่บังคับ)',
    cartEmailPlaceholder: 'you@example.com',
    bottles: 'ขวด',
    bottle: 'ขวด',
    viewDetails: 'ดูรายละเอียด',
    subscribeStrip: 'ไม่มีวันขาดตู้ สมัครรับน้ำขิงซ่าส่งถึงบ้านทุกสัปดาห์ ทุกสองสัปดาห์ หรือทุกเดือน',
    subscribeStripCta: 'สมัครรับสินค้าประจำ',
    purchaseOptions: 'ตัวเลือกการซื้อ',
    oneTime: 'ซื้อครั้งเดียว',
    perWeek: 'ทุกสัปดาห์',
    everyTwoWeeks: 'ทุก 2 สัปดาห์',
    perMonth: 'ทุกเดือน',
    savePercent: 'ประหยัด {percent}%',
    subscribeAndSave: 'สมัครรับและประหยัด',
    deliveredEvery: 'จัดส่ง{plan} ไม่มีวันขาดตู้',
    pauseAnytime: 'พักหรือยกเลิกได้ทุกเมื่อ',
    subscribeNudge: 'ด้วยการสมัครรับ — เลือกแพ็กเกจด้านบน',

    // Order
    orderSuccess: 'ขอบคุณ!',
    orderConfirmed: 'คำสั่งซื้อของคุณได้รับการยืนยันแล้ว',
    whatsNext: 'ขั้นตอนต่อไป',
    preparingOrder: 'เรากำลังเตรียมคำสั่งซื้อของคุณ คุณจะได้รับรายละเอียดการติดตามเมื่อจัดส่ง',
    orderShipped: 'คำสั่งซื้อของคุณจัดส่งแล้ว',

    // Hero
    heroBadge: 'ขิงแท้ · ผลิตในประเทศไทย',
    heroHeadline1: 'คิดแบบขิง',
    heroHeadline2: 'ดื่มให้แตกต่าง',
    heroSub: 'ขิงในแบบที่คุณไม่เคยดื่ม รสชาติจัดจ้าน วัตถุดิบจริง ผลิตในประเทศไทย ขิงที่มีคาแรกเตอร์ สดชื่นแบบเผ็ดซ่าถึงใจ',
    heroCtaShop: 'ช้อปเครื่องดื่ม',
    heroCtaStory: 'ดื่มยังไงให้อร่อย',
    heroTrust1: 'ขิงไทยสด',
    heroTrust2: 'มะนาวแท้',
    heroTrust3: 'หวานน้อย',
    heroPerks: 'จัดส่งฟรีเมื่อซื้อเกิน ฿500 · รับบัตรและพร้อมเพย์ · ส่งทั่วไทย',
    tickerExtra1: 'ผลิตในประเทศไทย',
    tickerExtra2: 'อร่อยสุดตอนเย็นจัด',

    // Lineup
    lineupLabel: 'ทำความรู้จัก',
    lineupTitle: 'ขิงสองสไตล์ ดื่มได้ทุกวัน',
    fizzName: 'Ginger Fizz',
    fizzThai: 'น้ำขิงซ่า',
    fizzTagline: 'ซ่า สดใส เผ็ดกำลังดี',
    fizzDesc: 'ขิงไทยสดกับมะนาวแท้ ซ่าแบบสะใจ หวานน้อยแต่เผ็ดชัด เปิดขวดเย็น ๆ ตอนบ่ายร้อน ๆ',
    teaName: 'Ginger Tea',
    teaThai: 'ชาขิง · Thai Spice',
    teaTagline: 'ต้มช้า เครื่องเทศหอม กลมกล่อม',
    teaDesc: 'ขิงแท้ต้มช้า ๆ กับตะไคร้ มะนาว และเครื่องเทศไทย รสเข้มกลมกล่อม ไม่ซ่า ดื่มกับน้ำแข็งก็อร่อย อุ่น ๆ หน้าฝนก็ดี',
    tasteKick: 'ความเผ็ดขิง',
    tasteSweet: 'ความหวาน',
    tasteFizz: 'ความซ่า',
    tasteSpice: 'เครื่องเทศ',
    tasteCitrus: 'ความเปรี้ยวสดชื่น',
    from: 'เริ่มต้น',
    shopFizz: 'ช้อปน้ำขิงซ่า',
    shopTea: 'ช้อปชาขิง',

    // Manifesto
    manifestoLabel: 'ทำไมต้อง GINGERBROS',
    manifestoTitle: 'ไม่ใช่น้ำขิงแบบที่คุณคุ้นเคย',
    manifestoBody: 'ขิงควรได้มากกว่าการอยู่ในตู้ครัวหรือซองน้ำขิงท้ายลิ้นชัก เราทำเครื่องดื่มขิงที่คุณอยากหยิบจริง ๆ เย็น จัดจ้าน ของจริง และอร่อยพอจะแบ่งเพื่อน ขิงในแบบใหม่ ทีละขวด',
    pillar1Title: 'ขิงคือพระเอก',
    pillar1Desc: 'ขิงไม่เคยเป็นตัวประกอบ ดื่มแล้วรู้เลย',
    pillar2Title: 'อร่อยต้องมาก่อน',
    pillar2Desc: 'เราเริ่มจากรสชาติ ถ้าไม่อร่อย เราไม่ขาย',
    pillar3Title: 'รากไทย สไตล์ใหม่',
    pillar3Desc: 'ขิงไทยสดและวัตถุดิบท้องถิ่น ผลิตในประเทศไทย สำหรับคนยุคนี้',
    manifestoCta: 'อ่านเรื่องราวของเรา',
    manifestoSticker: 'เสิร์ฟเย็นอร่อยสุด',

    // The GingerBros Way
    wayLabel: 'สไตล์ GINGERBROS',
    wayTitle: 'สี่วิธีดื่มขิงให้สุด',
    way1Title: 'ดื่มเย็น ๆ',
    way1Desc: 'ขวดเย็นจากตู้ แก้วเต็มน้ำแข็ง แค่นั้นเลย',
    way2Title: 'กินคู่กับอาหาร',
    way2Desc: 'ส้มตำ ไก่ย่าง ข้าวมันไก่ ขิงตัดเลี่ยนได้หมด',
    way3Title: 'มิกซ์ในแบบคุณ',
    way3Desc: 'ม็อกเทล ไฮบอล หรือเติมลงชาเย็น จัดเต็มได้เลย',
    way4Title: 'แบ่งกันซ่า',
    way4Desc: 'ดื่มกับเพื่อนอร่อยกว่า หิ้วไปทั้งแพ็ก',
    wayCta: 'ดูคู่มือขิง',

    // Bundles
    bundlesLabel: 'ตุนไว้ในตู้เย็น',
    bundlesTitle: 'ยิ่งซื้อเยอะ ยิ่งคุ้ม',
    bundlesSub: 'ส่วนลดคิดให้อัตโนมัติในตะกร้า ผสมน้ำขิงซ่ากับชาขิงได้ตามใจ',

    // Reviews
    reviewsLabel: 'รีวิวจากลูกค้า',
    reviewsTitle: 'เสียงจากคนที่ได้ลอง',
    pairsWith: 'ทานคู่กับ',

    // Business teaser
    businessLabel: 'สำหรับคาเฟ่ บาร์ และร้านอาหาร',
    businessTitle: 'ใส่ GingerBros ในเมนูของคุณ',
    businessSub: 'เข้าร่วมโปรแกรม Signature Serve รับตัวอย่างฟรี การ์ดสูตรเครื่องดื่ม คำบรรยายเมนู และราคาขายส่ง ลูกค้าได้ลองของใหม่ ร้านคุณได้เมนูที่คนถามถึง',
    businessCta: 'สมัครเป็นร้านค้าพันธมิตร',

    // Story
    storyLabel: 'เรื่องราวของเรา',
    storyTitle: 'รากเหง้าคือขิง ทำมาเพื่อวันนี้',
    storyPara1: 'GingerBros เริ่มจากคำถามง่าย ๆ ว่า ทำไมขิงในเมืองไทยยังมีภาพเป็นยาสามัญประจำบ้าน ทั้งที่ขิงอยู่ในแทบทุกครัว แต่เครื่องดื่มขิงที่เจอกลับมีแค่แบบซอง แบบชงร้อน หรือขวดจากร้านสมุนไพร เราอยากได้ขิงที่รสชาติเป็นของยุคนี้ เย็น สดใส และจัดจ้านนิด ๆ',
    storyPara2: 'ไทยปลูกขิงได้มหาศาล แต่ส่วนใหญ่ถูกส่งออกไปเป็นสินค้าของคนอื่น เราอยากให้ขิงไทยได้เฉิดฉายที่บ้านเกิด เราจึงเริ่มจากขิงไทยสด ใช้สูตรที่ตรงไปตรงมา ขิงจริง มะนาวจริง หวานน้อย และผลิตทุกขวดในประเทศไทย',
    storyPara3: 'เราไม่ได้มาขายยา เรามาทำให้ขิงเป็นเครื่องดื่มที่คุณหยิบตอนอยู่กับเพื่อน ตอนกินข้าว หรือตอนบ่ายที่ร้อนจัด คิดแบบขิง ดื่มให้แตกต่าง',
    storyCtaProcess: 'ช้อปเครื่องดื่ม',

    // Newsletter
    newsletterTitle: 'สิทธิ์ก่อนใคร',
    newsletterSub: 'เครื่องดื่มใหม่ การเติมสต็อก และโปรโมชั่นพิเศษ, รู้ก่อนคนอื่น',
    newsletterVerifyHint: 'ยืนยันอีเมล รับส่วนลด 10% สำหรับการสั่งซื้อครั้งแรก',
    newsletterEmailPlaceholder: 'กรอกอีเมลของคุณ',
    newsletterSubscribeBtn: 'สมัครรับข้อมูล',
    newsletterSubscribingBtn: 'กำลังส่ง…',
    newsletterNoSpam: 'ไม่มีสแปม ยกเลิกได้ทุกเมื่อ',
    newsletterCheckInbox: 'ตรวจสอบกล่องขาเข้า',
    newsletterCodeSentTo: 'เราส่งรหัส 6 หลักไปที่',
    newsletterClaimBtn: 'รับส่วนลด 10% ของฉัน →',
    newsletterVerifyingBtn: 'กำลังตรวจสอบ…',
    newsletterResendIn: 'ส่งใหม่ใน',
    newsletterResend: 'ส่งรหัสใหม่',
    newsletterResendSent: 'ส่งรหัสใหม่แล้ว ตรวจสอบกล่องขาเข้าของคุณ',
    catalogErrorTitle: 'โหลดหน้านี้ไม่สำเร็จ',
    catalogErrorBody: 'ไม่สามารถโหลดสินค้าได้ในขณะนี้ เป็นปัญหาของเรา ไม่ใช่การเชื่อมต่อของคุณ โปรดลองอีกครั้ง',
    catalogRetry: 'ลองอีกครั้ง',
    newsletterDoneTitle: 'ส่วนลดของคุณกำลังมา',
    newsletterDoneSub: 'ตรวจสอบกล่องขาเข้าของคุณสำหรับรหัสส่วนลด 10% ใช้ได้ภายใน 24 ชั่วโมง',
    newsletterCodeTitle: 'โค้ดส่วนลด 10% ของคุณ',
    newsletterCodeSub: 'เราส่งอีเมลไม่สำเร็จ กรุณาคัดลอกโค้ดนี้ไว้ ระบบจะใช้ให้ตอนชำระเงิน ใช้ได้ 24 ชั่วโมง',

    // Footer
    footerBrandBlurb: 'เครื่องดื่มขิงยุคใหม่ ผลิตในประเทศไทย ขิงไทยสด มะนาวแท้ หวานน้อย คิดแบบขิง ดื่มให้แตกต่าง',
    footerCopyright: 'สงวนลิขสิทธิ์',
  },
};

/** Values substituted into a copy key's `{placeholder}`s. */
export type TVars = Record<string, string | number>;

interface I18nContextType {
  locale: Locale;
  /**
   * Look up a string. Pass `vars` to fill `{placeholders}`; without them the
   * template is returned verbatim, so existing single-argument callers and the
   * hand-rolled `.split('{n}')` usages keep working.
   */
  t: (key: string, vars?: TVars) => string;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
}

const I18nContext = createContext<I18nContextType | null>(null);

export const LOCALE_STORAGE_KEY = 'gingerbros-locale';
/** Set once the visitor has answered the Thai offer bar; separate from a real choice. */
export const LOCALE_PROMPT_KEY = 'gingerbros-locale-prompt';

/**
 * Swap language in place: push the new URL in the shape React Router's history
 * uses, then fire popstate so the router and the basename in main.tsx both
 * pick it up. No reload, so scroll position and cart state stay put.
 */
function pushUrl(url: string) {
  const state = { usr: null, key: Math.random().toString(36).slice(2, 10), idx: (window.history.state?.idx ?? 0) + 1 };
  window.history.pushState(state, '', url);
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
}

/**
 * The locale comes from the URL (see src/lib/locale.ts), so server and client
 * always agree and Thai pages are crawlable. Switching language moves to the
 * other URL, and the choice is remembered so it survives the next visit.
 *
 * English is the default for everyone. We never auto-redirect a first-time
 * visitor into Thai: the old build sent anyone whose browser said Thai *or*
 * whose clock said Asia/Bangkok to /th, which hijacked ad and shared links and
 * dropped people into a layout they did not ask for. Detection now only
 * decides whether to *offer* Thai (see LocalePrompt), never where to send them.
 */
export function browserPrefersThai(): boolean {
  try {
    const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
    return langs.some((lang) => lang?.toLowerCase().startsWith('th'));
  } catch {
    return false;
  }
}

/** The language the visitor chose here, if they have chosen one. */
export function savedLocale(): Locale | null {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    return saved === 'th' || saved === 'en' ? saved : null;
  } catch {
    return null;
  }
}

export function I18nProvider({ children, locale }: { children: ReactNode; locale: Locale }) {
  useEffect(() => {
    document.documentElement.lang = locale;
    // Only an explicit choice of Thai moves a visitor off an English URL.
    // Nothing is inferred, so an ad or a shared link always opens where it
    // points; Thai is offered, not imposed (see LocalePrompt).
    if (locale !== 'en' || savedLocale() !== 'th') return;
    const path = window.location.pathname.replace(/\/$/, '') || '/';
    if (!hasThai(path)) return;
    window.location.replace(localizedPath(path, 'th') + window.location.search + window.location.hash);
  }, [locale]);

  const setLocale = useCallback((l: Locale) => {
    try { localStorage.setItem(LOCALE_STORAGE_KEY, l); } catch { /* ignore */ }
    if (l === locale) return;
    const current = window.location.pathname;
    // Collapse leading slashes/backslashes so a path like "//evil.com" can
    // never become a protocol-relative (off-site) redirect.
    const safe = `/${current.replace(/^[/\\]+/, '')}`;
    const routerPath = locale === 'th' ? safe.replace(/^\/th(?=\/|$)/, '') || '/' : safe;
    const target = hasThai(routerPath.replace(/\/$/, '') || '/') ? localizedPath(routerPath, l) : routerPath;
    if (l === 'th' && target === routerPath) {
      // No Thai version of this page yet: go to the Thai homepage instead.
      pushUrl('/th');
      return;
    }
    // Final guard: only ever navigate within this origin.
    const url = new URL(`/${target.replace(/^[/\\]+/, '')}${window.location.search}`, window.location.origin);
    if (url.origin !== window.location.origin) { window.location.href = '/'; return; }
    pushUrl(url.pathname + url.search);
  }, [locale]);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'en' ? 'th' : 'en');
  }, [locale, setLocale]);

  const t = useCallback(
    (key: string, vars?: TVars) => {
      const template = translations[locale]?.[key] ?? translations.en[key] ?? key;
      if (!vars) return template;
      // Unmatched placeholders stay literal rather than becoming "undefined",
      // so a half-translated key is visible in the UI instead of silent.
      return template.replace(/\{(\w+)\}/g, (match, name: string) =>
        name in vars ? String(vars[name]) : match,
      );
    },
    [locale]
  );

  return (
    <I18nContext.Provider value={{ locale, t, setLocale, toggleLocale }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}
