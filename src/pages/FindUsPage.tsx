import { Link } from 'react-router';
import SEO from '@/components/SEO';
import { SITE_URL } from '@/constants/site';
import { useI18n } from '@/context/I18nContext';
import { openExternalLink } from '@/lib/inAppBrowser';

export default function FindUsPage() {
  const { t } = useI18n();
  const L = (...args: string[]) => t(args[0]);

  const channels = [
    {
      name: 'gingerbrosshop.com',
      desc: L(
        'The full range, every pack size and the best deals. Delivered across Thailand, with a cold-chain option.',
        'ครบทุกสินค้า ทุกขนาดแพ็ก และดีลที่ดีที่สุด ส่งทั่วไทย พร้อมตัวเลือกจัดส่งแบบควบคุมอุณหภูมิ'
      ),
      href: '/shop',
      cta: L('Shop online', 'ช้อปออนไลน์'),
      internal: true,
    },
    {
      name: 'LINE',
      desc: L(
        'Order, ask questions or check on a delivery. Add us and say hi.',
        'สั่งซื้อ ถามคำถาม หรือเช็กสถานะการจัดส่ง แอดเราไว้ทักได้เลย'
      ),
      href: 'https://line.me/R/ti/p/@852nqred',
      cta: L('Add @852nqred', 'แอด @852nqred'),
    },
    {
      name: 'Shopee',
      desc: L(
        'Prefer to shop on Shopee? Find the GingerBros store there.',
        'ชอบช้อปบน Shopee มากกว่า? หาร้าน GingerBros ได้ที่นั่นเลย'
      ),
      href: 'https://shopee.co.th/drinkgingerbros',
      cta: L('Open Shopee', 'เปิด Shopee'),
    },
    {
      name: 'Instagram & TikTok',
      desc: L(
        'Pop-ups, markets and where we are this week: we post it first on socials.',
        'ป็อปอัป ตลาดนัด และจุดที่เราไปออกบูธสัปดาห์นี้ เราลงโซเชียลก่อนเสมอ'
      ),
      href: 'https://www.instagram.com/drinkgingerbros',
      cta: L('Follow @drinkgingerbros', 'ติดตาม @drinkgingerbros'),
    },
  ];

  return (
    <>
      <SEO
        route="/find-us"
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: L('Find GingerBros', 'หาซื้อ GingerBros'),
          url: `${SITE_URL}/find-us`,
        }}
      />
      <section className="bg-warm-white pb-20 pt-32 md:pt-40">
        <div className="mx-auto max-w-[1180px] px-4 sm:px-6">
          <span className="font-body text-[12px] font-semibold uppercase tracking-[0.16em] text-rust">
            {L('Find us', 'หาซื้อเรา')}
          </span>
          <h1 className="font-poster mt-3 text-[clamp(2.8rem,8vw,6.5rem)] text-deep-brown">
            {L('Get your hands on a bottle.', 'หาขวดของคุณให้เจอ')}
          </h1>
          <ul className="mt-12 grid gap-5 md:grid-cols-2">
            {channels.map((c) => (
              <li key={c.name} className="flex flex-col rounded-[24px] border border-soft-peach bg-white p-7 shadow-panel">
                <h2 className="font-display text-[1.5rem] font-bold text-deep-brown">{c.name}</h2>
                <p className="mt-2 flex-grow font-body text-[15px] text-earth">{c.desc}</p>
                {c.internal ? (
                  <Link to={c.href} className="mt-5 self-start rounded-full bg-charcoal px-6 py-3 font-body text-[13px] font-bold uppercase tracking-[0.08em] text-cream hover:bg-deep-brown">{c.cta} →</Link>
                ) : (
                  <a href={c.href} target="_blank" rel="noopener noreferrer" onClick={(e) => openExternalLink(e, c.href)} className="mt-5 self-start rounded-full bg-charcoal px-6 py-3 font-body text-[13px] font-bold uppercase tracking-[0.08em] text-cream hover:bg-deep-brown">{c.cta} ↗</a>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-12 rounded-[28px] bg-ginger p-8 md:p-10">
            <h2 className="font-poster text-[clamp(2rem,5vw,3.5rem)] text-charcoal">
              {L('Want GingerBros at your café?', 'อยากให้ GingerBros อยู่ที่ร้านคุณ?')}
            </h2>
            <p className="mt-3 max-w-[560px] font-body text-[16px] text-charcoal">
              {L(
                "We're looking for cafés, bars, restaurants and shops to stock us. Samples are on us.",
                'เรากำลังมองหาร้านกาแฟ บาร์ ร้านอาหาร และร้านค้าที่จะวางขายสินค้าเรา มีตัวอย่างให้ชิมฟรี'
              )}
            </p>
            <Link to="/business" className="mt-6 inline-block rounded-full bg-charcoal px-7 py-3.5 font-body text-[13px] font-bold uppercase tracking-[0.1em] text-cream hover:bg-deep-brown">
              {L('Become a stockist →', 'เป็นตัวแทนจำหน่าย →')}
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
