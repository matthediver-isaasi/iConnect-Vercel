import {test,expect} from '@playwright/test';
import {installCommunicationReportFixture} from './member-communication-status.fixture.mjs';

test('category policy defaults on, saves off, reopens, and survives public audience changes',async({page,baseURL})=>{
  const pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  await installCommunicationReportFixture(page,baseURL);
  await page.route(/\.(?:webp|png|svg|jpe?g)(?:\?.*)?$/,route=>route.continue());
  await page.route('**/api/admin/external-subscribers',route=>route.fulfill({json:{counts:{}}}));
  await page.route('**/api/email-campaigns?**',route=>{
    const url=new URL(route.request().url());
    return route.fulfill({json:url.searchParams.has('summary') ?
      {sentCampaigns:0,draftCount:0,scheduledCount:0,totalSent:0,totalOpened:0,totalClicked:0,avgOpenRate:0,avgClickRate:0} :
      url.searchParams.has('lifecycle') ? {ready:true} : []});
  });
  const categories=[{id:'legacy',name:'Legacy news',is_active:true,member_enabled:true},
    {id:'protected',name:'Job postings',is_active:true,member_enabled:true,system_key:'job_postings'}];
  const writes=[];
  await page.route('**/api/entities/CommunicationCategory**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname.includes('CommunicationCategoryRole'))return route.fulfill({json:[]});
    if(req.method()==='GET')return route.fulfill({json:categories});
    const body=req.postDataJSON();writes.push(body);
    if(req.method()==='POST')categories.push({...body,id:'new-category'});
    else Object.assign(categories.find(c=>c.id===url.pathname.split('/').at(-1)),body);
    return route.fulfill({json:categories.at(-1)});
  });
  await page.goto('/CommunicationsManagement');
  await page.getByTestId('tab-categories').click();
  await expect(page.getByTestId('button-edit-category-protected')).toBeDisabled();
  await page.getByTestId('button-edit-category-legacy').click();
  const toggle=page.getByTestId('switch-category-blocked-organizations');
  await expect(toggle).toBeChecked();
  await expect(page.getByRole('dialog')).toContainText('Subscriptions, opt-outs and individual login restrictions still apply.');
  await toggle.click();
  await page.getByTestId('select-category-audience').click();
  await page.getByRole('option',{name:'Public only',exact:true}).click();
  await expect(toggle).toHaveCount(0);
  await page.getByTestId('select-category-audience').click();
  await page.getByRole('option',{name:'Public and members',exact:true}).click();
  await expect(toggle).not.toBeChecked();
  await page.screenshot({path:'/tmp/category-organization-policy-dialog.png'});
  await page.getByTestId('button-save-category').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes[0].send_to_login_blocked_organizations).toBe(false);
  await page.getByTestId('button-edit-category-legacy').click();
  await expect(toggle).not.toBeChecked();
  await page.getByTestId('button-cancel-category').click();
  await page.getByTestId('button-add-category').click();
  await expect(toggle).toBeChecked();
  await page.getByTestId('input-category-name').fill('New category');
  await page.getByTestId('button-save-category').click();
  await expect.poll(()=>writes.length).toBe(2);
  expect(writes[1].send_to_login_blocked_organizations).toBe(true);
  expect(pageErrors).toEqual([]);
});

test('signed-out blocked members can use category and global opt-out controls',async({page,baseURL})=>{
  await installCommunicationReportFixture(page,baseURL);
  await page.route(/\.(?:webp|png|svg|jpe?g)(?:\?.*)?$/,route=>route.continue());
  await page.route('**/email-preferences?**',route=>route.continue());
  await page.route('**/api/auth/**',route=>route.fulfill({json:null}));
  const data={success:true,email:'blocked@example.invalid',firstName:'Blocked',isMember:true,optedOutAll:false,
    categories:[{id:'news',name:'News',isSubscribed:true}]};
  const writes=[];
  await page.route('**/api/email-preferences?**',route=>{
    if(route.request().method()==='POST'){
      const body=route.request().postDataJSON();writes.push(body);
      if(body.action==='toggle_all')data.optedOutAll=body.optOutAll;
      else data.categories[0].isSubscribed=body.isSubscribed;
    }
    return route.fulfill({json:data});
  });
  await page.goto('/email-preferences?t=isolated-blocked-member-link');
  await expect(page.getByText('News',{exact:true})).toBeVisible();
  const switches=page.getByRole('switch');
  await expect(switches).toHaveCount(2);
  await page.getByRole('switch',{name:'News emails',exact:true}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({action:'set_category_subscription',categoryId:'news',isSubscribed:false});
  await page.getByRole('switch',{name:'Stop all marketing emails',exact:true}).click();
  await expect.poll(()=>writes.length).toBe(2);
  expect(writes[1]).toMatchObject({action:'toggle_all',optOutAll:true});
});
