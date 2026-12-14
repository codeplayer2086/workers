import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { CVDocumentA4 } from './CVDocumentA4';
import type { CompanyCvTemplate, WorkerDetail } from '../../types/portal';
const candidate = {
  id:'worker', workerCode:'W001', fullNameEn:'Test Worker', fullNameAr:'عامل', dateOfBirth:'1997-08-15', gender:'FEMALE', nationality:'Bangladeshi', religion:'MUSLIM', maritalStatus:'MARRIED', childrenCount:1, passportNumber:'TEST123', occupationCode:'HOUSE_MAID', educationCode:null, experienceYears:2, previousCountries:[{countryCode:'KSA',years:2}], arabicLevel:'BASIC',englishLevel:'NO', skillsMatrix:{baby_care:'YES',cleaning:'YES'}, phoneNumber:'PRIVATE_PHONE',addressEn:'PRIVATE_ADDRESS', facePhotoPath:null,fullBodyPhotoPath:null,
} as WorkerDetail;
for (const layout of ['CV','CV3','BIODATA'] as const) for (const language of ['EN','AR'] as const) {
  test(`${layout} renders in ${language} without exposing internal contact fields`, () => {
    const html = renderToStaticMarkup(<CVDocumentA4 candidate={candidate} company={null} template={null} language={language} layout={layout} />);
    assert.ok(html.includes(`data-cv-layout="${layout}"`));
    assert.ok(html.includes(language === 'AR' ? 'عامل' : 'Test Worker'));
    assert.ok(!html.includes('PRIVATE_PHONE'));
    assert.ok(!html.includes('PRIVATE_ADDRESS'));
  });
}

test('reference-specific sections are present without inventing private or uncollected information', () => {
  const render = (layout: 'CV' | 'CV3' | 'BIODATA') => renderToStaticMarkup(<CVDocumentA4 candidate={candidate} company={null} template={null} language="EN" layout={layout} />);
  assert.ok(render('CV').includes('Experience (specify locations)'));
  assert.ok(render('CV3').includes('Contract period'));
  assert.ok(render('CV3').includes('Place of issue'));
  const bio = render('BIODATA');
  assert.ok(bio.includes('Sponsor name'));
  assert.ok(bio.includes('Write'));
  assert.ok(bio.includes('Speak'));
  assert.ok(bio.includes('Conditions'));
  assert.ok(!bio.includes('PRIVATE_PHONE'));
  const hidden = renderToStaticMarkup(<CVDocumentA4 candidate={candidate} company={null} template={{showPassportNumber:false,showSalary:false,showBorderAndIqama:false,visibleFields:{height:false,weight:false,children:false,notes:false,education:false,placeOfBirth:false}} as any} language="EN" layout="CV" />);
  assert.ok(!hidden.includes('TEST123'));
  assert.ok(!hidden.includes('Passport number'));
  assert.ok(!hidden.includes('Salary'));
});

test('all three documents use only the supplied full-width company frame', () => {
  const company = { id:'company',nameEn:'LEGACY COMPANY TITLE',nameAr:'OLD ARABIC TITLE',logoPath:'/api/files/logos/old-logo.png',cvHeaderPath:'/api/files/headers/frame.png' } as any;
  const template = { headerTextEn:'LEGACY HEADER TEXT', headerTextAr:'OLD HEADER TEXT' } as any;
  for (const layout of ['CV','CV3','BIODATA'] as const) {
    const html = renderToStaticMarkup(<CVDocumentA4 candidate={candidate} company={company} template={template} language="EN" layout={layout} />);
    assert.ok(html.includes('/api/files/headers/frame.png'));
    assert.ok(!html.includes('old-logo.png'));
    assert.ok(!html.includes('LEGACY COMPANY TITLE'));
    assert.ok(!html.includes('LEGACY HEADER TEXT'));
    const empty = renderToStaticMarkup(<CVDocumentA4 candidate={candidate} company={{...company,cvHeaderPath:null}} template={template} language="EN" layout={layout} />);
    assert.match(empty, /<header style="height:148\.8px;margin-bottom:10px;width:100%"><\/header>/);
    assert.ok(!empty.includes('old-logo.png'));
    assert.ok(!empty.includes('LEGACY COMPANY TITLE'));
  }
});

test('CV3 uses the available passport copy when passport details are enabled', () => {
  const passportCopyPath = '/api/files/docs/test-passport.webp';
  const withCopy = { ...candidate, passportCopyPath };
  const render = (layout: 'CV' | 'CV3' | 'BIODATA', hidePassport = false) => renderToStaticMarkup(
    <CVDocumentA4 candidate={withCopy} company={null} template={hidePassport ? { showPassportNumber: false } as any : null}
      language="EN" layout={layout} />
  );
  assert.ok(render('CV3').includes(passportCopyPath));
  assert.ok(!render('CV3', true).includes(passportCopyPath));
  assert.ok(!render('CV').includes(passportCopyPath));
  assert.ok(!render('BIODATA').includes(passportCopyPath));
});

test('Cloud dispatch CVs omit identifiers, passport copies, and free-text notes', () => {
  const worker = {
    ...candidate,
    passportCopyPath: '/api/files/docs/private-passport.webp',
    iqamaNumber: 'PRIVATE_IQAMA',
    borderNumber: 'PRIVATE_BORDER',
    notesEn: 'PRIVATE_NOTE',
    notesAr: 'PRIVATE_NOTE_AR',
  };
  for (const layout of ['CV', 'CV3', 'BIODATA'] as const) {
    for (const language of ['EN', 'AR'] as const) {
      const html = renderToStaticMarkup(
        <CVDocumentA4 candidate={worker} company={null} template={null} language={language} layout={layout} hideSensitiveDetails />,
      );
      assert.doesNotMatch(html, /TEST123|private-passport\.webp|PRIVATE_IQAMA|PRIVATE_BORDER|PRIVATE_NOTE/);
      assert.ok(html.includes(language === 'AR' ? worker.fullNameAr || worker.fullNameEn : worker.fullNameEn));
    }
  }
});

test('CV3 shows birth and passport dates as DD/MM/YYYY in both languages', () => {
  const dates = {
    ...candidate, passportIssueDate: '2025-11-07T00:00:00Z', passportExpiryDate: '2030-11-06T00:00:00Z',
  };
  for (const language of ['EN', 'AR'] as const) {
    const html = renderToStaticMarkup(<CVDocumentA4 candidate={dates} company={null} template={null} language={language} layout="CV3" />);
    for (const displayed of ['15/08/1997', '07/11/2025', '06/11/2030']) assert.ok(html.includes(displayed));
  }
});

test('CV and CV3 use larger type in their selected detail tables', () => {
  const headings = {
    CV: ['PERSONAL INFORMATION', 'LANGUAGE PROFICIENCY'],
    CV3: ['PERSONAL INFORMATION', 'LANGUAGE KNOWN', 'PASSPORT DETAILS', 'WORK EXPERIENCE'],
  } as const;
  for (const layout of ['CV', 'CV3'] as const) {
    const html = renderToStaticMarkup(<CVDocumentA4 candidate={candidate} company={null} template={null} language="EN" layout={layout} />);
    for (const label of headings[layout]) {
      assert.match(html, new RegExp(`<h3[^>]+font-size:13px[^>]*>${label}</h3><table[^>]+font-size:14px`));
    }
    assert.match(html, new RegExp(`<h3[^>]+font-size:11px[^>]*>${layout === 'CV' ? 'WORK EXPERIENCE' : 'EXPERIENCE'}</h3>`));
  }
});

test('CV section headings use the company palette and language-specific letter spacing', () => {
  const template = { primaryColor: '#174c39', secondaryColor: '#dff6e9' } as CompanyCvTemplate;
  for (const layout of ['CV', 'CV3', 'BIODATA'] as const) {
    for (const language of ['EN', 'AR'] as const) {
      const html = renderToStaticMarkup(
        <CVDocumentA4 candidate={candidate} company={null} template={template} language={language} layout={layout} />,
      );
      const headings = [...html.matchAll(/<h3 style="([^"]+)">/g)];
      assert.ok(headings.length > 0);
      for (const [, style] of headings) {
        assert.ok(style.includes('min-height:24px'));
        assert.ok(style.includes('padding:5px 8px'));
        assert.ok(style.includes('background-color:#dff6e9;color:#174c39'));
        assert.ok(style.endsWith(language === 'AR' ? 'letter-spacing:0' : 'letter-spacing:0.03em'));
      }
    }
  }
});

test('CV full-body photo fills the table-sized cell in both languages', () => {
  const withPhoto = { ...candidate, fullBodyPhotoPath: '/api/files/full/test-worker.webp' };
  for (const language of ['EN', 'AR'] as const) {
    const html = renderToStaticMarkup(
      <CVDocumentA4 candidate={withPhoto} company={null} template={null} language={language} layout="CV" />,
    );
    assert.doesNotMatch(html, /height:455px/);
    assert.match(html, /<div style="position:relative;[^"]+border-left:none;[^"]+"><div style="position:absolute;inset:0;[^"]+"><div style="width:100%;height:100%;[^"]+"><img[^>]+object-fit:contain/);
  }
});
