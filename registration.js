(() => {
  const { fields, chamberUrl } = window.CompanyInfo;
  const content = window.SAINTRA_CONTENT || {}, settings = content.settings || {};
  const safe = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  function text(id) {
    const key = 'legal:' + id, en = document.documentElement.lang === 'en';
    return (en ? content.i18n : content.ar)?.[key] || fields[key][en ? 'en' : 'ar'];
  }
  const label = id => '<span data-content-key="legal:' + id + '">' + safe(text(id)) + '</span>';
  const official = value => {
    try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password ? safe(u.href) : ''; }
    catch { return ''; }
  };
  const doc = /^\/media\/[a-f0-9-]{36}$/.test(settings.certificateImage) ? settings.certificateImage : '/membership.jpg';
  const phone = String(settings.phone || '').trim(), email = String(settings.email || '').trim();
  const tel = phone.replace(/[^+\d]/g,''), wa = String(settings.whatsapp || '').replace(/\D/g,'');
  const links = [];
  if (/^\+?\d{7,15}$/.test(tel) && !/^\+?963900000000$/.test(tel)) links.push('<a dir="ltr" href="tel:'+tel+'">'+safe(phone)+'</a>');
  if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) && !/\.example$/i.test(email)) links.push('<a dir="ltr" href="mailto:'+safe(email)+'">'+safe(email)+'</a>');
  if (/^\d{7,15}$/.test(wa)) links.push('<a href="https://wa.me/'+wa+'" target="_blank" rel="noopener noreferrer">'+label('whatsapp')+' <bdi dir="ltr">+'+wa+'</bdi></a>');
  const chamber = official(settings.chamberUrl || chamberUrl), verify = official(settings.verificationUrl);
  const external = (url,id) => url ? '<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+label(id)+' ↗</a>' : '';
  const icons = [
    '<path d="M2 9h20L12 3 2 9Zm2 12h16M6 12v6m6-6v6m6-6v6"/>',
    '<path d="m8 15-1 7 5-3 5 3-1-7"/><circle cx="12" cy="9" r="7"/><path d="m9 9 2 2 4-4"/>',
    '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><path d="M14 6h7m-3.5-3.5v7M3 17.5h7m-3.5-3.5v7"/>',
    '<path d="m10 13 4-4m-6 2-3 3a4 4 0 0 0 6 6l3-3m2-4 3-3a4 4 0 0 0-6-6l-3 3"/>'
  ];
  document.getElementById('trustStrip').innerHTML = ['registered','member','solutions','partners'].map((id,i)=>
    '<a href="'+['/legal','/legal','/services','/contact'][i]+'"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[i]+'</svg>'+label(id)+'</a>').join('');
  document.getElementById('firmFooter').innerHTML = '<p>'+label('footer')+'</p><p>'+label('city')+'</p><p>'+label('numberLabel')+' <bdi>'+label('number')+'</bdi></p><a href="/legal">'+label('page')+'</a>';
  document.getElementById('contactLinks').innerHTML = links.join('');
  function render(full) {
    const heading = full ? 'h1' : 'h2';
    const rows = ['name','number','chamber','city','brand'].map(id =>
      '<div><dt>'+label(id+'Label')+'</dt><dd><bdi>'+label(id)+'</bdi></dd></div>').join('');
    const image = '<button type="button" class="cert-preview" data-show-cert><img src="'+safe(doc)+'" loading="lazy" alt="" width="2100" height="1496"><span>'+label('view')+'<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" aria-hidden="true"><path d="M14 4h6v6M4 14v6h6M20 4l-7 7M4 20l7-7"/></svg></span></button>';
    const details = '<div class="firm-info"><'+heading+'>'+label(full?'page':'title')+'</'+heading+'><p>'+label('about')+'</p><dl>'+rows+'</dl>'+
      (full ? '<p class="firm-help">'+label('help')+'</p>' : '')+
      '<div class="firm-actions">'+(full?'':'<a href="/legal">'+label('page')+'</a>')+external(verify,'verify')+external(chamber,'chamberLink')+'</div></div>';
    const card = '<section class="wrap firm-grid">'+details+'<figure>'+image+'<figcaption>'+label('certificate')+'</figcaption></figure></section>';
    if (!full) return card;
    return card+'<section class="wrap firm-more"><div><h2>'+label('contacts')+'</h2><address>'+label('address')+'</address>'+links.join('')+'<a href="/contact">'+label('contact')+'</a></div>'+
      '<div><h2>'+label('policies')+'</h2><a href="/privacy">'+label('privacy')+'</a><a href="/terms">'+label('terms')+'</a></div></section>';
  }
  const viewer = document.createElement('dialog');
  viewer.id = 'certViewer';
  viewer.setAttribute('aria-labelledby','certTitle');
  viewer.innerHTML = '<div class="cert-tools"><strong id="certTitle">'+label('certificate')+'</strong><button type="button" id="certZoom"></button><button type="button" id="certClose">'+label('close')+' ×</button></div><div class="cert-scroll"><img alt=""></div>';
  document.body.append(viewer);
  const zoom = viewer.querySelector('#certZoom'), image = viewer.querySelector('img');
  function setZoom(on) {
    viewer.classList.toggle('zoomed',on);
    zoom.innerHTML = label(on?'shrink':'enlarge');
    zoom.setAttribute('aria-pressed',String(on));
  }
  zoom.onclick = image.onclick = () => setZoom(!viewer.classList.contains('zoomed'));
  viewer.querySelector('#certClose').onclick = () => viewer.close();
  viewer.onclick = e => { if(e.target === viewer) viewer.close(); };
  document.addEventListener('click', e => {
    if (!e.target.closest('[data-show-cert]')) return;
    image.src = doc; image.alt = text('certificate');
    setZoom(false); viewer.showModal();
  });
  function seo() {
    if (!document.querySelector('#page .firm-more')) return;
    document.title = text('page') + ' · ' + text('brand');
    document.querySelector('meta[name=description]').content = text('about');
  }
  window.Registration = {render,seo};
})();
