import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
globalThis.React = React;
const { DirectoryMemberCard } = await import('./DirectoryCards.jsx');
const { DirectoryGuestDetailBody } = await import('./DirectoryGuestDetailDialog.jsx');
const { TooltipProvider } = await import('../ui/tooltip.jsx');

const member = { id: 'member', first_name: 'Test', last_name: 'Member', organization_group_name: 'Example Group' };
const card = settings => renderToStaticMarkup(
  <TooltipProvider><DirectoryMemberCard member={member} displaySettings={settings} isGuest /></TooltipProvider>,
);
const detail = (settings, directory = {}) => renderToStaticMarkup(
  <DirectoryGuestDetailBody record={member} entityType="member" displaySettings={settings}
    directory={directory} customFieldsLabel="Additional Information" />,
);

test('shared member cards and guest details omit Organisation Group by default', () => {
  assert.doesNotMatch(card({}), /Example Group/);
  assert.doesNotMatch(detail({}), /Example Group/);
});

test('front and back group visibility are independent in shared renderers', () => {
  assert.match(card({ show_organization_group: { front: true } }), /Example Group/);
  assert.doesNotMatch(detail({ show_organization_group: { front: true } }), /Example Group/);
  assert.doesNotMatch(card({ show_organization_group: { back: true } }), /Example Group/);
  assert.match(detail({ show_organization_group: { back: true } }), /Example Group/);
});

test('group details honor core and custom field ordering and omit absent values', () => {
  const html = renderToStaticMarkup(
    <DirectoryGuestDetailBody record={member} entityType="member"
      displaySettings={{ show_organization_group: true }}
      directory={{ back_field_order: ['custom:field', 'show_organization_group', 'show_organization'] }}
      fields={[{ id: 'field', label: 'Specialty', field_type: 'text' }]}
      values={{ field: 'Example Specialty' }} organization={{ name: 'Example Organisation' }}
      customFieldsLabel="Additional Information" />,
  );
  assert.ok(html.indexOf('Example Specialty') < html.indexOf('Example Group'));
  assert.ok(html.indexOf('Example Group') < html.indexOf('Example Organisation'));
  const empty = renderToStaticMarkup(
    <TooltipProvider><DirectoryMemberCard member={{ id: 'empty' }} displaySettings={{ show_organization_group: true }} isGuest /></TooltipProvider>,
  );
  assert.doesNotMatch(empty, /card-member-org-group/);
});
