/**
 * Thai copy for phrases that are written in English at the call site.
 *
 * Keys are the English sentence exactly as it appears in the UI, so anyone can
 * find a translation by searching for the words they see on the site. Values
 * are the Thai version. Missing entries fall back to English automatically
 * (see `t()` in src/context/I18nContext.tsx).
 *
 * Keep this file flat and alphabetical-ish per page. Brand names and product
 * names that should stay English (Ginger Fizz, Ginger Tea, LINE, Shopee) are
 * deliberately absent.
 */
export const THAI_PHRASES: Record<string, string> = {
  // ── Shared / navigation ────────────────────────────────────────────────
  Home: 'หน้าแรก',
  'Ginger Guide': 'คู่มือขิง',

  // ── Find us ────────────────────────────────────────────────────────────
  'Find us': 'หาซื้อเรา',
  'Find GingerBros': 'หาซื้อ GingerBros',
  'Get your hands on a bottle.': 'หาขวดของคุณให้เจอ',
  'The full range, every pack size and the best deals. Delivered across Thailand, with a cold-chain option.':
    'สินค้าครบทุกแบบ ทุกขนาดแพ็ก และดีลที่ดีที่สุด จัดส่งทั่วไทย พร้อมตัวเลือกควบคุมอุณหภูมิ',
  'Shop online': 'ช้อปออนไลน์',
  'Order, ask questions or check on a delivery. Add us and say hi.':
    'สั่งซื้อ สอบถาม หรือเช็กสถานะจัดส่ง แอดเราแล้วทักมาได้เลย',
  'Add @852nqred': 'แอด @852nqred',
  'Prefer to shop on Shopee? Find the GingerBros store there.':
    'ถ้าถนัดช้อปใน Shopee ค้นหาร้าน GingerBros ได้เลย',
  'Open Shopee': 'เปิด Shopee',
  'Pop-ups, markets and where we are this week: we post it first on socials.':
    'ป็อปอัป ตลาดนัด และเราอยู่ที่ไหนสัปดาห์นี้ เราลงโซเชียลก่อนใคร',
  'Follow @drinkgingerbros': 'ติดตาม @drinkgingerbros',
  'Want GingerBros at your café?': 'อยากให้ GingerBros อยู่ที่ร้านคุณ?',
  "We're looking for cafés, bars, restaurants and shops to stock us. Samples are on us.":
    'เรากำลังมองหาร้านกาแฟ บาร์ ร้านอาหาร และร้านค้าที่จะวางขายสินค้าเรา มีตัวอย่างให้ชิมฟรี',
  'Become a stockist →': 'เป็นตัวแทนจำหน่าย →',

  // ── Guide index / article chrome ───────────────────────────────────────
  'The Ginger Guide': 'คู่มือขิง',
  'The Ginger Guide by GingerBros': 'คู่มือขิงโดย GingerBros',
  'How to serve, mix and pair ginger drinks: recipes, mocktails, Thai food pairings and Thai ginger know-how from GingerBros.':
    'วิธีเสิร์ฟ ผสม และจับคู่เครื่องดื่มขิง สูตร ม็อกเทล การจับคู่กับอาหารไทย และความรู้เรื่องขิงไทยจาก GingerBros',
  'How to serve it, what to mix it with, what to eat with it, and everything worth knowing about Thai ginger.':
    'วิธีเสิร์ฟ เมนูที่เข้ากัน อาหารที่กินคู่ได้ และทุกเรื่องที่ควรรู้เกี่ยวกับขิงไทย',
  'Search serves, recipes, pairings…': 'ค้นหาวิธีเสิร์ฟ สูตร และการจับคู่…',
  'Clear search': 'ล้างการค้นหา',
  Featured: 'แนะนำ',
  'Read the full story': 'อ่านเรื่องเต็ม',
  'Filter articles by category': 'กรองบทความตามหมวดหมู่',
  article: 'บทความ',
  articles: 'บทความ',
  matching: 'ที่ตรงกับ',
  'No articles found': 'ไม่พบบทความ',
  'Try a different search or browse all categories.': 'ลองค้นหาคำอื่น หรือเลือกดูทุกหมวดหมู่',
  'Reset filters': 'ล้างตัวกรอง',
  'Sources are provided for general education. This article is not medical advice; consult a healthcare professional for personal guidance.':
    'แหล่งข้อมูลนี้ให้ไว้เพื่อความรู้ทั่วไป ไม่ใช่คำแนะนำทางการแพทย์ หากมีข้อสงสัยควรปรึกษาผู้เชี่ยวชาญ',
  'Taste the difference': 'ลองความต่าง',
  'Fresh Thai ginger, real lime, low sugar. Grab a bottle and try it for yourself.':
    'ขิงไทยสด มะนาวแท้ น้ำตาลต่ำ หยิบขวดหนึ่งมาลองด้วยตัวเอง',
  'Shop GingerBros': 'ช้อป GingerBros',

  // ── Shop / cards ───────────────────────────────────────────────────────
  'Shop categories': 'หมวดหมู่สินค้า',
  Kegs: 'ถังเค็ก',
  Taps: 'ก๊อก',
  Disconnects: 'ข้อต่อ',
  Cleaning: 'ทำความสะอาด',
  'More gear': 'อุปกรณ์อื่น',
  'KegLand and Five Star gear for kegging, carbonating and pouring at home.':
    'อุปกรณ์ KegLand และ Five Star สำหรับบรรจุถัง อัดแก๊ส และรินดื่มที่บ้าน',
  'Homebrewer?': 'ชอบทำเบียร์เอง?',
  'Browse brewing equipment →': 'ดูอุปกรณ์ทำเบียร์ →',
  Signature: 'ซิกเนเจอร์',
  New: 'ใหม่',
  'Best seller': 'ขายดี',
  'Best Seller': 'ขายดี',
  'Fizz & Tea Duo': 'Fizz + Tea คู่',
  '6-Packs': 'แพ็ก 6 ขวด',

  // Product / bundle names and descriptions that come from Stripe in English.
  'Fizz Tea Duo': 'Fizz + Tea คู่',
  'Fizz Tea 4-Pack': 'Fizz + Tea 4 ขวด',
  'One Ginger Fizz and one Ginger Tea. Try both.':
    'น้ำขิงซ่า 1 ขวด กับชาขิง 1 ขวด ลองทั้งสองแบบ',
  'Two Ginger Fizz and two Ginger Tea.': 'น้ำขิงซ่า 2 ขวด กับชาขิง 2 ขวด',
  'Ginger Fizz 2-Pack': 'Ginger Fizz 2 ขวด',
  'Ginger Fizz 3-Pack': 'Ginger Fizz 3 ขวด',
  'Ginger Fizz 6-Pack': 'Ginger Fizz 6 ขวด',
  'Ginger Tea 2-Pack': 'Ginger Tea 2 ขวด',
  'Ginger Tea 3-Pack': 'Ginger Tea 3 ขวด',
  'Ginger Tea 6-Pack': 'Ginger Tea 6 ขวด',

  // ── Newsletter ─────────────────────────────────────────────────────────
  'Email address': 'อีเมล',
  'Failed to subscribe': 'สมัครไม่สำเร็จ',
  'Verification failed': 'ยืนยันไม่สำเร็จ',
  'We could not resend the code. Please try again.': 'ส่งรหัสอีกครั้งไม่สำเร็จ กรุณาลองใหม่',
  'Verification code digit {n}': 'รหัสยืนยันหลักที่ {n}',

  // ── Business / wholesale ───────────────────────────────────────────────
  'GingerBros for Business': 'GingerBros สำหรับธุรกิจ',
  'Wholesale pricing and the Signature Serve programme for cafés, restaurants, bars and hotels in Thailand.':
    'ราคาขายส่งและโปรแกรม Signature Serve สำหรับคาเฟ่ ร้านอาหาร บาร์ และโรงแรมในประเทศไทย',
  'FOR CAFÉS, BARS, RESTAURANTS & HOTELS': 'สำหรับคาเฟ่ บาร์ ร้านอาหาร และโรงแรม',
  'Put GingerBros on your menu.': 'วาง GingerBros ไว้บนเมนูของคุณ',
  "Real ginger drinks your guests haven't seen before. Great margins, reliable supply, and a drink people ask about by name.":
    'เครื่องดื่มขิงสมัยใหม่ที่แขกของคุณยังไม่เคยเห็น กำไรดี จัดส่งมั่นคง และเป็นเครื่องดื่มที่คนเรียกชื่อ',
  'Request a quote →': 'ขอใบเสนอราคา →',
  'The Signature Serve programme': 'โปรแกรม Signature Serve',
  'Everything you need to sell it.': 'ทุกอย่างที่ต้องใช้เพื่อขายมัน',
  'Free samples': 'ตัวอย่างฟรี',
  'Taste Fizz and Tea with your team before you commit. Up to 3 of each drink. Samples are free; shipping is a flat ฿50.':
    'ลอง Fizz และ Tea กับทีมก่อนตัดสินใจ สูงสุด 3 ขวดต่อชนิด ตัวอย่างฟรี ค่าจัดส่งแบบเหมา ฿50',
  'Recipe card': 'การ์ดสูตร',
  'Three signature serves your staff can make in seconds.':
    'สามสูตรซิกเนเจอร์ที่พนักงานทำได้ในไม่กี่วินาที',
  'Menu copy': 'ข้อความเมนู',
  'Ready-to-use descriptions in Thai and English.': 'คำอธิบายพร้อมใช้ทั้งภาษาไทยและอังกฤษ',
  'Tabletop display': 'ที่ตั้งโต๊ะ',
  'A small branded stand so guests notice it.': 'แท่นแบรนด์เล็ก ๆ ให้แขกสังเกตเห็น',
  'Wholesale pricing': 'ราคาขายส่ง',
  'Trade rates that get better as you grow.': 'ราคาขายส่งที่ดียิ่งขึ้นเมื่อคุณเติบโต',
  'Social collabs': 'คอลแลบโซเชียล',
  'We feature our partner venues on our channels.': 'เราโปรโมตร้านพาร์ตเนอร์บนช่องทางของเรา',
  'Real Trade Pricing': 'ราคาขายส่งจริง',
  'Competitive wholesale margins for cafes, restaurants, bars, hotels, gyms, and retailers. The more you commit, the better your rate.':
    'กำไรขายส่งที่แข่งขันได้สำหรับคาเฟ่ ร้านอาหาร บาร์ โรงแรม ยิม และร้านค้า ยิ่งสั่งมาก ราคายิ่งดี',
  'Reliable Delivery': 'จัดส่งเชื่อถือได้',
  'Scheduled wholesale deliveries so your shelves stay stocked.':
    'จัดส่งขายส่งตามกำหนด เพื่อให้ชั้นวางสินค้าไม่ขาด',
  'Consistent Quality': 'คุณภาพสม่ำเสมอ',
  'Fresh Thai ginger, real lime, and the same recipe in every batch.':
    'ขิงไทยสด มะนาวแท้ และสูตรเดียวกันในทุกแบตช์',
  'Volume Discounts': 'ส่วนลดตามปริมาณ',
  'Tiered pricing that rewards larger and more frequent orders.':
    'ราคาแบบขั้นบันไดที่ตอบแทนคำสั่งซื้อจำนวนมากและสม่ำเสมอ',
  'Flexible Packaging': 'บรรจุภัณฑ์ยืดหยุ่น',
  'Ginger Fizz and Ginger Tea by the case, with 6-packs available for retail.':
    'Ginger Fizz และ Ginger Tea เป็นลัง พร้อมแพ็ก 6 ขวดสำหรับขายปลีก',
  'Fresh Rotation': 'สินค้าสดหมุนเวียน',
  'Every bottle is dated, so you always know what to sell first.':
    'ทุกขวดมีวันที่ เพื่อให้รู้ว่าควรขายอะไรก่อน',
  'Volume Pricing Tiers': 'ระดับราคาตามปริมาณ',
  'Exact trade pricing is customised based on your volume, frequency, and location. Request a quote below.':
    'ราคาขายส่งจะปรับตามปริมาณ ความถี่ และทำเลของคุณ ขอใบเสนอราคาด้านล่าง',
  Starter: 'เริ่มต้น',
  Regular: 'ประจำ',
  Partner: 'พาร์ตเนอร์',
  '1 case': '1 ลัง',
  '5+ cases': '5+ ลัง',
  '20+ cases': '20+ ลัง',
  'Trade rate': 'ราคาขายส่ง',
  'Volume pricing': 'ราคาตามปริมาณ',
  'Partner rates': 'ราคาพาร์ตเนอร์',
  'Perfect for small cafes and trial placements.': 'เหมาะสำหรับคาเฟ่เล็ก ๆ และการลองวางขาย',
  'Best for established venues with steady demand.': 'เหมาะกับร้านที่มียอดขายสม่ำเสมอ',
  'For chains, hotels, and high-volume accounts.': 'สำหรับเชน โรงแรม และลูกค้าปริมาณมาก',
  'Wholesale Products': 'สินค้าขายส่ง',
  'Two drinks. Both come in a 330ml bottle, 24 bottles to a case. Mix and match.':
    'สองเครื่องดื่ม ขวดละ 330 มล. 24 ขวดต่อลัง ผสมได้ตามต้องการ',
  'Sparkling ginger drink. Fresh Thai ginger, real lime, low sugar. Best served ice cold, or in cocktails and mocktails.':
    'เครื่องดื่มขิงซ่า ขิงไทยสด มะนาวแท้ น้ำตาลต่ำ เสิร์ฟเย็นจัด หรือใส่ค็อกเทลและม็อกเทล',
  'Still, not fizzy. Real ginger slowly simmered with lemongrass, lime and spices. Serve iced or warm.':
    'ไม่ซ่า ขิงจริงเคี่ยวช้า ๆ กับตะไคร้ มะนาว และเครื่องเทศ เสิร์ฟเย็นหรืออุ่น',
  '330ml bottle · 24 per case': 'ขวด 330 มล. · 24 ขวดต่อลัง',
  'Selling in a shop? Ask for 6-packs (6 × 330ml, 4 packs per case). Same bottles, just packed for shelves.':
    'ขายในร้านค้า? ขอแพ็ก 6 ขวดได้ (6 × 330 มล. 4 แพ็กต่อลัง) ขวดเดียวกัน แพ็กสำหรับชั้นวาง',
  'Request a Quote': 'ขอใบเสนอราคา',
  'Tell us about your business and the volume you need. We will respond with custom trade pricing and delivery options within 24 hours.':
    'บอกเราเกี่ยวกับธุรกิจและปริมาณที่ต้องการ เราจะตอบกลับพร้อมราคาขายส่งและตัวเลือกการจัดส่งภายใน 24 ชั่วโมง',

  // Wholesale form
  'Who are you?': 'คุณคือใคร?',
  'Business name *': 'ชื่อธุรกิจ *',
  'Your name *': 'ชื่อของคุณ *',
  'Email *': 'อีเมล *',
  'Phone or LINE (optional)': 'โทรศัพท์หรือ LINE (ไม่บังคับ)',
  'What kind of place is it? (optional)': 'เป็นสถานที่แบบไหน? (ไม่บังคับ)',
  'What do you need?': 'คุณต้องการอะไร?',
  'A price quote': 'ใบเสนอราคา',
  'Trade prices for your venue.': 'ราคาขายส่งสำหรับร้านของคุณ',
  'Taste it first (free samples)': 'ลองก่อน (ตัวอย่างฟรี)',
  'Try the drinks with your team. Up to 3 of each, for a flat ฿50 shipping fee.':
    'ลองดื่มกับทีมของคุณ ได้สูงสุด 3 ขวดต่อชนิด ค่าจัดส่งแบบเหมา ฿50',
  'Tell us about your quote': 'รายละเอียดใบเสนอราคา',
  'Which drinks? Tap all that apply.': 'สนใจเครื่องดื่มไหน? เลือกได้หลายอย่าง',
  '6-packs for retail shelves': 'แพ็ก 6 ขวด สำหรับชั้นวางสินค้า',
  'Roughly how much per month?': 'ปริมาณต่อเดือนโดยประมาณ?',
  'Cold-chain delivery': 'จัดส่งแบบควบคุมอุณหภูมิ',
  'Insulated box with ice packs (extra charge). Otherwise standard courier.':
    'กล่องฉนวนพร้อมเจลเย็น (มีค่าใช้จ่ายเพิ่ม) หรือจัดส่งแบบปกติ',
  'How many sample bottles?': 'ต้องการตัวอย่างกี่ขวด?',
  'Pick at least one bottle.': 'เลือกอย่างน้อยหนึ่งขวด',
  'Where should we send them? *': 'ส่งไปที่ไหน? *',
  'Venue name, street, district, province, postcode': 'ชื่อร้าน ถนน เขต จังหวัด รหัสไปรษณีย์',
  'Anything else we should know? (optional)': 'มีอะไรให้เรารู้เพิ่มเติมไหม? (ไม่บังคับ)',
  'Your venue, timing, questions…': 'ข้อมูลร้าน ช่วงเวลา คำถาม…',
  'Sending…': 'กำลังส่ง…',
  'Send quote + samples request': 'ส่งคำขอใบเสนอราคา + ตัวอย่าง',
  'Request free samples': 'ขอตัวอย่างฟรี',
  'Request my quote': 'ขอใบเสนอราคา',
  'Tick at least one: a price quote or free samples.':
    'เลือกอย่างน้อยหนึ่งอย่าง: ใบเสนอราคา หรือตัวอย่างฟรี',
  'Choose how many sample bottles you would like.': 'เลือกจำนวนขวดตัวอย่างที่ต้องการ',
  'Add an address so we know where to send your samples.': 'กรอกที่อยู่เพื่อให้เราส่งตัวอย่างได้',
  'Something went wrong. Please try again.': 'เกิดข้อผิดพลาด กรุณาลองอีกครั้ง',
  'Failed to send inquiry.': 'ส่งคำขอไม่สำเร็จ',
  'Thanks, {name}!': 'ขอบคุณ {name}!',
  'We have your request for': 'เราได้รับคำขอสำหรับ',
  '(including {n} sample bottles)': '(รวมตัวอย่าง {n} ขวด)',
  'and will reply within 24 hours.': 'และจะตอบกลับภายใน 24 ชั่วโมง',
  'Samples are free; we will email a link to pay the flat ฿50 delivery.':
    'ตัวอย่างฟรี เราจะส่งลิงก์ให้ชำระค่าจัดส่งแบบเหมา ฿50 ทางอีเมล',
  'Thanks. The flat ฿{fee} delivery is paid. We will pack your samples and send them out within one business day.':
    'ขอบคุณ ค่าจัดส่งแบบเหมา ฿{fee} ชำระแล้ว เราจะแพ็คตัวอย่างและจัดส่งภายในหนึ่งวันทำการ',
  'Your inquiry is in, but the flat ฿{fee} delivery was not paid. The payment link is in the email we sent; reply to it if you need a new one.':
    'เราได้รับคำขอของคุณแล้ว แต่ยังไม่ได้ชำระค่าจัดส่งแบบเหมา ฿{fee} ลิงก์ชำระเงินอยู่ในอีเมลที่เราส่งไป ตอบกลับอีเมลนั้นหากต้องการลิงก์ใหม่',
  '{n} bottles in total (up to {max} of each). Samples are free; shipping is a flat ฿{fee}.':
    '{n} ขวดรวม (สูงสุด {max} ขวดต่อชนิด) ตัวอย่างฟรี ค่าจัดส่งแบบเหมา ฿{fee}',

  // Wholesale select options
  Café: 'คาเฟ่',
  Restaurant: 'ร้านอาหาร',
  Bar: 'บาร์',
  'Hotel / Resort': 'โรงแรม / รีสอร์ต',
  'Shop / Grocery': 'ร้านค้า / ซูเปอร์มาร์เก็ต',
  'Gym / Wellness': 'ยิม / เวลเนส',
  'Event / Catering': 'งานอีเวนต์ / จัดเลี้ยง',
  Other: 'อื่น ๆ',
  'Just trying it': 'แค่อยากลอง',
  '1–5 cases / month': '1–5 ลัง / เดือน',
  '5–20 cases / month': '5–20 ลัง / เดือน',
  '20+ cases / month': '20+ ลัง / เดือน',
  'Sparkling · fresh ginger + real lime': 'ซ่า · ขิงสด + มะนาวแท้',
  'Still · ginger, lemongrass + spices': 'ไม่ซ่า · ขิง ตะไคร้ + เครื่องเทศ',

  // ── Guide short labels (footer/home) ───────────────────────────────────
  'How to serve Fizz': 'วิธีเสิร์ฟ Fizz',
  'Drinks with Thai food': 'ดื่มกับอาหารไทย',
  'Ginger mocktails': 'ม็อกเทลขิง',
  'Tea: hot or iced': 'ชา: ร้อนหรือเย็น',
  'Thai ginger 101': 'ขิงไทย 101',

  // ── Wholesale additions ────────────────────────────────────────────────
  'Business name': 'ชื่อธุรกิจ',
  'Your name': 'ชื่อของคุณ',
  Email: 'อีเมล',
  'Phone or LINE': 'โทรศัพท์หรือ LINE',
  'Try the drinks with your team. Up to {max} of each, for a flat ฿{fee} shipping fee.':
    'ลองดื่มกับทีมของคุณ สูงสุด {max} ขวดต่อชนิด ค่าจัดส่งแบบเหมา ฿{fee}',
  'Scheduled wholesale deliveries across Thailand by standard courier, with cold-chain delivery available as an option.':
    'จัดส่งขายส่งตามกำหนดทั่วประเทศไทยด้วยขนส่งมาตรฐาน พร้อมตัวเลือกจัดส่งควบคุมอุณหภูมิ',
  'Fresh Thai ginger in every bottle. Ginger Fizz with real lime, Ginger Tea slow-simmered with lemongrass and spices.':
    'ขิงไทยสดในทุกขวด Ginger Fizz กับมะนาวแท้ Ginger Tea เคี่ยวช้ากับตะไคร้และเครื่องเทศ',
  'Tiered pricing starting at just 1 case. Save more as your volume grows, no long-term contract required.':
    'ราคาตามระดับ เริ่มต้นที่ 1 ลัง ประหยัดมากขึ้นเมื่อปริมาณเพิ่ม ไม่ต้องผูกสัญญาระยะยาว',
  'Ginger Fizz and Ginger Tea by the case. Mix and match to suit your menu.':
    'Ginger Fizz และ Ginger Tea ขายเป็นลัง ผสมได้ตามเมนูของคุณ',
  'Every bottle is dated, and we plan deliveries with you so your fridge is always stocked with fresh bottles.':
    'ทุกขวดมีวันผลิต และเราวางแผนจัดส่งร่วมกับคุณ ตู้เย็นของคุณจึงมีขวดสดเสมอ',
  // ── Thai product page ──────────────────────────────────────────────────
  'A bottle of each, so you can try both.': 'อย่างละขวด ลองได้ทั้งสองแบบ',
  'Product not found.': 'ไม่พบสินค้านี้',
  'Back to shop': 'กลับไปที่ร้านค้า',
  'Open {name} image gallery': 'เปิดดูรูป {name} แบบเต็มจอ',
  'Previous photo': 'รูปก่อนหน้า',
  'Next photo': 'รูปถัดไป',
  'View {name} photo {n}': 'ดูรูป {name} ที่ {n}',
  'Play video': 'เล่นวิดีโอ',
  'This item is available in English for now.': 'สินค้านี้มีคำอธิบายภาษาอังกฤษก่อน',
  'View in English →': 'ดูหน้าภาษาอังกฤษ →',
  'Read the guide →': 'อ่านคู่มือ →',
  Breadcrumb: 'เส้นทาง',
  Shop: 'ร้านค้า',
  'Loading…': 'กำลังโหลด…',
};
