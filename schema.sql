-- مسار: الوحدات + حسابات مالك/مشرف
-- شغّل الملف كاملًا مرة واحدة في Supabase SQL Editor بعد إنشاء المشروع.
-- لا يوجد أي عمود لرقم مالك/عميل: أكواد فقط.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role text not null default 'pending' check (role in ('owner','admin','pending')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.units (
  code integer primary key check (code > 0),
  type text not null check (length(trim(type)) > 0),
  deal text not null check (length(trim(deal)) > 0),
  area text not null check (length(trim(area)) > 0),
  size text,
  price text,
  deposit text,
  details text,
  status text not null default 'available' check (status in ('available','unavailable')),
  photo_url text,
  photo_path text,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at before update on public.profiles
for each row execute function public.touch_updated_at();

drop trigger if exists units_touch_updated_at on public.units;
create trigger units_touch_updated_at before update on public.units
for each row execute function public.touch_updated_at();

create or replace function public.current_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid();
$$;
create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_role() = 'owner', false);
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_role() in ('owner','admin'), false);
$$;

alter table public.profiles enable row level security;
alter table public.units enable row level security;

drop policy if exists "profiles read own or owner" on public.profiles;
create policy "profiles read own or owner" on public.profiles
for select to authenticated using (id = auth.uid() or public.is_owner());

drop policy if exists "profiles signup pending" on public.profiles;
create policy "profiles signup pending" on public.profiles
for insert to authenticated
with check (
  id = auth.uid() and role = 'pending'
  and lower(email) = lower(coalesce(auth.jwt() ->> 'email',''))
);

drop policy if exists "profiles owner updates" on public.profiles;
create policy "profiles owner updates" on public.profiles
for update to authenticated using (public.is_owner()) with check (public.is_owner());

drop policy if exists "profiles owner deletes" on public.profiles;
create policy "profiles owner deletes" on public.profiles
for delete to authenticated using (public.is_owner() and id <> auth.uid());

drop policy if exists "units public read" on public.units;
create policy "units public read" on public.units
for select to anon, authenticated using (true);

drop policy if exists "units admin insert" on public.units;
create policy "units admin insert" on public.units
for insert to authenticated with check (public.is_admin());

drop policy if exists "units admin update" on public.units;
create policy "units admin update" on public.units
for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "units admin delete" on public.units;
create policy "units admin delete" on public.units
for delete to authenticated using (public.is_admin());

-- تفعيل أول مالك: إيميل طه فقط، بعد تأكيد الإيميل، ولو مفيش مالك قبل كده.
create or replace function public.claim_first_owner()
returns void language plpgsql security definer set search_path = public, auth as $$
declare
  v_email text;
  v_confirmed timestamptz;
begin
  if auth.uid() is null then raise exception 'login required'; end if;
  select lower(email), email_confirmed_at into v_email, v_confirmed
  from auth.users where id = auth.uid();
  if v_email <> 'titotaha20301@gmail.com' then raise exception 'owner email mismatch'; end if;
  if v_confirmed is null then raise exception 'email confirmation required'; end if;
  if exists (select 1 from public.profiles where role = 'owner') then
    raise exception 'owner already exists';
  end if;
  insert into public.profiles (id,email,role) values (auth.uid(),v_email,'owner')
  on conflict (id) do update set email = excluded.email, role = 'owner';
end;
$$;
revoke all on function public.claim_first_owner() from public;
grant execute on function public.claim_first_owner() to authenticated;

insert into storage.buckets (id,name,public)
values ('unit-photos','unit-photos',true)
on conflict (id) do update set public = true;

drop policy if exists "unit photos public read" on storage.objects;
create policy "unit photos public read" on storage.objects
for select to anon, authenticated using (bucket_id = 'unit-photos');

drop policy if exists "unit photos admin insert" on storage.objects;
create policy "unit photos admin insert" on storage.objects
for insert to authenticated with check (bucket_id = 'unit-photos' and public.is_admin());

drop policy if exists "unit photos admin update" on storage.objects;
create policy "unit photos admin update" on storage.objects
for update to authenticated using (bucket_id = 'unit-photos' and public.is_admin())
with check (bucket_id = 'unit-photos' and public.is_admin());

drop policy if exists "unit photos admin delete" on storage.objects;
create policy "unit photos admin delete" on storage.objects
for delete to authenticated using (bucket_id = 'unit-photos' and public.is_admin());

-- بذرة الـ92 وحدة الحالية
insert into public.units (code,type,deal,area,size,price,deposit,details,status) values
(434,'محل','إيجار','الشعراوي القديم بجوار سوبر ماركت السندس، ناحية شارع النزهة','عرض 3 × طول 10','12000','50000','مدة ثلاث سنين، متاح فيديو','available'),
(433,'شقة','إيجار','أرض الحافي - بعد قهوة الكرنك - شارع أسامة بدوي',null,'2200','تقديمة 230000','الدور الأخير (الـ6)، متشطبة، فيها عدادات، متاح فيديو','available'),
(432,'شقة','بيع','متفرعة من شارع اللواء، بيجام، شبرا الخيمة','130م','900000',null,'في برج بأسانسير، ناصية على شارعين، ثامن بلكونة، 3 غرف وريسبشن وبلكونة وحمام ومطبخ، تشطيب جبس بورد، عداد كهرباء ومياه، الغاز موجود في البرج، متاح فيديو','available'),
(431,'منزل','بيع','شارع 6م متفرع من شارع عمر مكرم بجوار نادي بيجام، شبرا الخيمة','86م','2900000',null,'منزل ملاكي 3 أدوار، الأول مخزن، الثاني سوبر لوكس غرفتان وريسبشن، الثالث طوب أحمر، متاح فيديو','available'),
(430,'شقة','بيع','متفرعة من شارع السوق، جمال عبد الناصر، منطي، شبرا الخيمة','120م','800000',null,'ثالث بلكونة، 3 غرف وريسبشن، تشطيب جبس بورد، عداد كهرباء وغاز ومياه، متاح فيديو','available'),
(429,'شقة','بيع','متفرعة من شارع السوق، جمال عبد الناصر، منطي، شبرا الخيمة','120م','750000',null,'الدور السادس، 3 غرف وريسبشن، تشطيب جبس بورد، متاح فيديو','available'),
(428,'شقة','بيع','بيجام، شبرا الخيمة','80م صافي','950000',null,'منزل 5 أدوار، يجمع إيجار 5500 شهريًا، متاح صور','available'),
(427,'شقة','بيع','متفرعة من شارع اللواء، بيجام، شبرا الخيمة','75م','520000',null,'رابع بلكونة، 3 غرف وصالة، تشطيب جبس بورد، متاح فيديو','available'),
(426,'شقة','بيع','متفرعة من شارع اللواء، بيجام، شبرا الخيمة','75م','550000',null,'3 غرف وصالة، تشطيب جبس بورد، متاح فيديو','available'),
(425,'شقة','بيع','قرب أول أرض الحافي وبنزينة منطي','85م','480000',null,'رابع بلكونة وأخير، غرفتان وريسبشن، سوبر لوكس، متاح فيديو','available'),
(424,'شقة','بيع','غير مذكورة في الجروب',null,null,null,'الدور الرابع، أوضتين وصالة','available'),
(423,'كافيه','إيجار','زهراء مدينة نصر — شارع 6 أكتوبر متفرع من حسني مبارك','200م داخلي','25000','شهرين','كافيه شعبي، بدون خارجي، مقدم شهرين، عقد سنة','available'),
(422,'شقة','بيع','الشارع الجديد — أبو الهنا','90م','650000',null,null,'available'),
(421,'شقة','إيجار','أم بيومي — آخر شارع قهوة عسلية','90م','3500 / 3000 / 2500 حسب الدور','15000','عرسان فقط، 2 وصالة، تسليم لوكس بعد شهرين، غاز وكهربا عداد قديم','available'),
(420,'محل','إيجار','ترعة الشابوري','20م','3000','شهرين','مدة سنتين','available'),
(419,'شقة','إيجار','آخر كريستال عصفور','75م','3000','3000',null,'available'),
(418,'شقة','إيجار','أم بيومي',null,null,null,'شقق عرسان','available'),
(415,'مخزن','إيجار','نزلة بهتيم','120م','5000',null,null,'available'),
(414,'شقة','إيجار','الشعراوي القديم','120م',null,'10000','الإيجار غير مذكور','available'),
(413,'شقة','بيع','أم بيومي','95م','750000',null,null,'available'),
(412,'شقة','إيجار','بجوار نادي بهتيم',null,'2000',null,null,'available'),
(411,'شقة','إيجار','بهتيم',null,'1500',null,null,'available'),
(410,'شقة','بيع','برج كوكو','127م','2250000',null,null,'available'),
(409,'شقة','بيع','برج القصاص','115م + روف','1500000',null,null,'available'),
(408,'مكتب','إيجار','الشارع الجديد',null,'8000','20000',null,'available'),
(407,'شقة','إيجار','شارع السيدة زينب أمام هايبر الروضة',null,'4000','10000','دور خامس، 3 غرف، أول سكن','available'),
(406,'كافيه','إيجار','مصر الجديدة',null,'80000',null,'تنازل 500,000','available'),
(405,'كافيه','إيجار','مدينة نصر — حي السفارات','150م','60000',null,null,'available'),
(402,'كافيه','إيجار','شارع 26 يوليو','210م + 100م خارجي','85000',null,null,'available'),
(401,'كافيه','إيجار','الدقي','55م','17000',null,'تنازل 200,000','available'),
(399,'كافيه','إيجار','الدقي — شارع مصدق','دورين','90000',null,null,'available'),
(362,'كافيه','إيجار','المهندسين','200م','100000',null,null,'available'),
(325,'شقة','بيع','آخر شارع الـ 8 - قرب مساكن السيسي والروضة','70 متر','550000',null,'الدور الخامس، غرفتين + ريسبشن، تشطيب عالي جداً - هاي لوكس، قابل للتفاوض البسيط، متاح صور','available'),
(435,'شقة','إيجار','أرض الجنينة - شارع الأحمدي',null,'1500','تقديمة 150000','أوضتين + صالة، عدادات كاملة، متاح فيديو','available'),
(404,'شقة','بيع','أرض المحلاوي','120م',null,null,'السعر غير مذكور في الجروب','available'),
(403,'محل','بيع','بيجام',null,'سعر المتر 50000',null,'مؤجر حاليًا بإيجار 9000 ثم 14000 كما في الإعلان','available'),
(400,'شقة','بيع','أول شارع الروضة قرب قهوة المحلاوي','85م','720000',null,'دور ثامن، برج بأسانسير، شقتان متاحتان، قابل لتفاوض بسيط، إعادة نشر كود 370','available'),
(398,'شقة','إيجار','العزبة الحمراء أمام مستشفى بهتيم','95م','4000','15000','غرفتان وصالة وريسبشن وطرقة، عدادات وغاز، الدور الرابع (تحديث)','available'),
(397,'شقة','بيع','بطن الجبل','75م','600000',null,null,'available'),
(396,'شقة','بيع','المنشية الجديدة',null,'320000',null,null,'available'),
(395,'شقة','بيع','أطلس سيتي','165م','1250000',null,null,'available'),
(394,'شقة','إيجار','عزبة رستم','60م','2000',null,null,'available'),
(393,'شقة','بيع','آخر الروضة',null,'870000',null,null,'available'),
(392,'شقة','بيع','أمام مستشفى ناصر','110م','850000',null,null,'available'),
(391,'شقة','بيع','منشية البكري خلف نادي هليوبوليس','135م','5300000',null,null,'available'),
(390,'شقة','إيجار','منشية عبد المنعم رياض',null,'3200 / 3000',null,'السادس 3200، السابع 3000','available'),
(389,'شقة','إيجار','الشارع الجديد',null,'14000',null,'مفروشة','available'),
(385,'شقة','بيع','أحمد عرابي',null,'1700000',null,null,'available'),
(383,'شقة','إيجار','منشية عبد المنعم رياض',null,'3200 / 3000',null,'السادس 3200، السابع 3000','available'),
(382,'شقة','إيجار','دائري بهتيم',null,'1500',null,null,'available'),
(381,'محل','بيع','أم بيومي','50م','2250000',null,null,'available'),
(380,'شقة','إيجار','الحسيني','90م','4500',null,null,'available'),
(379,'شقة','إيجار','أحمد عرابي','60م','1200','مقدم 170000','بتقديمة','available'),
(378,'شقة','بيع','الشعراوي','100م','800000',null,null,'available'),
(377,'شقة','إيجار','الشعراوي',null,'2000',null,null,'available'),
(376,'شقة','غير مذكور','غير مذكورة في الجروب',null,null,null,'السعر والمساحة غير مذكورين','available'),
(374,'شقة','بيع','أم بيومي',null,'380000',null,null,'available'),
(373,'شقة','إيجار','الحسيني','120م','4500',null,null,'available'),
(372,'شقة','إيجار','المحلاوي','95م','1800','مقدم 260000','بتقديمة','available'),
(371,'شقة','بيع','أمام سنتر عبد الله بمنطي، شبرا الخيمة','63م',null,null,'شقة إسكان، غرفتان وصالة وحمام ومطبخ، دور أول علوي على الشارع الرئيسي، تشطيب لوكس يحتاج دهانًا بسيطًا، عداد كهرباء كارت وغاز طبيعي ووحدة رفع، قسط 194، السعر الإجمالي غير مذكور','available'),
(370,'شقة','بيع','أول شارع الروضة قرب قهوة المحلاوي','85م','720000',null,'دور ثامن، برج بأسانسير، شقتان متاحتان، قابل لتفاوض بسيط','available'),
(369,'منزل','بيع','بيجام','75م','600000',null,'بيت','available'),
(368,'شقة','إيجار','مسطرد','110م',null,null,'قيمة الإيجار غير مذكورة','available'),
(367,'شقة','إيجار','مسطرد','100م','2500',null,null,'available'),
(365,'شقة','إيجار','ميت نما','80م','1800','مقدم 160000','بتقديمة','available'),
(364,'شقة','بيع','عمر بن الخطاب','80م','550000',null,null,'available'),
(363,'شقة','إيجار','مدينة السعادة','140م','5800',null,null,'available'),
(361,'شقة','إيجار','برج شبرا',null,'2800','مقدم 300000','بتقديمة','available'),
(360,'شقة','غير مذكور','بجوار القاعات','120م',null,null,'نوع البيع/الإيجار والسعر غير مذكورين','available'),
(359,'شقة','إيجار','غير مذكورة في الجروب',null,'2500',null,null,'available'),
(358,'شقة','إيجار','الشعراوي',null,'4000',null,null,'available'),
(357,'شقة','بيع','شارع الأهرام','90م','650000',null,null,'available'),
(356,'شقة','إيجار','أم بيومي',null,'1400','مقدم 230000','بتقديمة','available'),
(355,'شقة','إيجار','أرض الجنينة',null,'1800','مقدم 190000','بتقديمة','available'),
(354,'شقة','إيجار','أرض الحافي','80م','2500','مقدم 260000','بتقديمة','available'),
(353,'شقة','إيجار','الصفتي','55م','1000','مقدم 150000','بتقديمة','available'),
(352,'شقة','إيجار','بهتيم','60م','2300',null,null,'available'),
(351,'شقة','بيع','مساكن بهتيم',null,'490000',null,null,'available'),
(350,'شقة','إيجار','منشية عبد المنعم رياض',null,'2000',null,null,'available'),
(349,'شقة','بيع','أول الروضة','85م','700000',null,null,'available'),
(348,'شقة','بيع','أول الروضة','85م','700000',null,null,'available'),
(347,'شقة','إيجار','بهتيم','70م','2000',null,null,'available'),
(346,'شقة','بيع','منشية الحرية','70م','380000',null,null,'available'),
(345,'شقة','بيع','شارع الورشة',null,'420000',null,null,'available'),
(344,'محل','بيع','مسطرد','150م','2200000',null,null,'available'),
(342,'شقة','بيع','الشعراوي','90م','800000',null,null,'available'),
(341,'شقة','بيع','مسطرد','90م','500000',null,null,'available'),
(340,'شقة','بيع / إيجار','مدينة نصر','130م','3000000 / إيجار 20000',null,'للبيع 3 مليون أو للإيجار 20000','available'),
(339,'شقة','بيع','الشارع الجديد','90م','750000',null,null,'available'),
(338,'شقة','إيجار','دجلة تاورز','150م',null,null,'مفروش','available'),
(337,'مكتب','إيجار','مكرم عبيد','100م','18000',null,'إداري','available'),
(336,'شقة','إيجار','جامع الحرمين',null,'4000','10000',null,'available')
on conflict (code) do nothing;
