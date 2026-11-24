// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { excludeOpeningComments, OPENING_COMMENT_END } from './opening-comments';

const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const wrap = (body: string) => `<w:document xmlns:w="${NS}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`;
const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const parse = (text: string) => new DOMParser().parseFromString(text, 'application/xml');
const text = (xml: string) => [...parse(xml).getElementsByTagNameNS(NS, 't')].map(t => t.textContent).join('');

describe('감수 코멘트 앞부분 제외', () => {
  it('기준 문장이 없으면 원본 XML을 그대로 반환한다', () => {
    const xml = wrap(p('No reviewer comments here.'));
    expect(excludeOpeningComments(xml)).toEqual({ xml, removed: false });
  });
  it('기준 문장을 포함해 앞부분을 제거하고 본문과 구역 설정을 보존한다', () => {
    const result = excludeOpeningComments(wrap(p('Long introductory feedback.') + p(OPENING_COMMENT_END) + p('Body text.')));
    expect(result.removed).toBe(true); expect(text(result.xml)).toBe('Body text.');
    expect(parse(result.xml).getElementsByTagNameNS(NS, 'sectPr')).toHaveLength(1);
  });
  it('서로 다른 글자 서식·문단·공백·보이지 않는 공백으로 나뉜 문장도 찾는다', () => {
    const marker = '<w:p><w:r><w:t>단락 앞 숫자는</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t> 기존\u200b 단락</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>순서입니다 .</w:t></w:r></w:p>';
    const result = excludeOpeningComments(wrap(p('Feedback.') + marker + p('Body.')));
    expect(result.removed).toBe(true); expect(text(result.xml)).toBe('Body.');
  });
  it('기준 문장 뒤 같은 문단에 남은 글의 문단·글자 서식을 유지한다', () => {
    const body = `<w:p><w:pPr><w:pStyle w:val="BodyStyle"/><w:spacing w:after="180"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="C92841"/></w:rPr><w:t xml:space="preserve">Feedback. ${OPENING_COMMENT_END} Body stays red and bold.</w:t></w:r></w:p>`;
    const result = excludeOpeningComments(wrap(body));
    const xml = parse(result.xml);
    expect(text(result.xml)).toBe(' Body stays red and bold.');
    expect(xml.getElementsByTagNameNS(NS, 'pStyle')[0].getAttributeNS(NS, 'val')).toBe('BodyStyle');
    expect(xml.getElementsByTagNameNS(NS, 'color')[0].getAttributeNS(NS, 'val')).toBe('C92841');
    expect(xml.getElementsByTagNameNS(NS, 'b')).toHaveLength(1);
    expect(xml.getElementsByTagNameNS(NS, 'spacing')[0].getAttributeNS(NS, 'after')).toBe('180');
  });
  it('앞쪽 빈 문단과 이전 페이지 나눔만 제거하고 뒤쪽 페이지 나눔은 유지한다', () => {
    const body = p('Feedback.') + p(OPENING_COMMENT_END) + p('   ')
      + '<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:br w:type="page"/><w:lastRenderedPageBreak/><w:t>First body.</w:t></w:r></w:p>'
      + '<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:br w:type="page"/><w:t>Later body.</w:t></w:r></w:p>';
    const result = excludeOpeningComments(wrap(body));
    const xml = parse(result.xml);
    expect(text(result.xml)).toBe('First body.Later body.');
    expect(xml.getElementsByTagNameNS(NS, 'p')).toHaveLength(2);
    expect(xml.getElementsByTagNameNS(NS, 'br')).toHaveLength(1);
    expect(xml.getElementsByTagNameNS(NS, 'pageBreakBefore')).toHaveLength(1);
    expect(xml.getElementsByTagNameNS(NS, 'lastRenderedPageBreak')).toHaveLength(0);
  });
  it('기준 문장 바로 뒤 괄호 안내가 있으면 함께 제외한다', () => {
    const result = excludeOpeningComments(wrap(p(OPENING_COMMENT_END) + p('(Additional instructions.)') + p('Body.')));
    expect(text(result.xml)).toBe('Body.');
  });
  it('J님의 괄호 안내문 전체를 제외한다', () => {
    const note = '(수정본을 작성할 때는 글자 수 제한을 맞추기 위해 내용을 축약하지 말고, 요청드린 내용 보충에만 집중해주세요. 이 과정에서 분량이 다소 초과하더라도 괜찮습니다. 내용을 무리하게 줄이면 필요한 설명이나 문장 간의 논리적 연결이 생략되어, 수정한 내용을 다시 보완해야 하는 문제가 생길 수 있습니다. 중복 표현 정리와 최종 분량 조절은 다음 감수 과정에서 진행하겠습니다.)';
    const result = excludeOpeningComments(wrap(p('기존 내용을 재구성한 예문을 써 두었으니 참고해주세요. ' + OPENING_COMMENT_END) + p('  ') + p(note) + p('1. Body (important detail).')));
    expect(text(result.xml)).toBe('1. Body (important detail).');
  });
  it('괄호 안내가 여러 문단·서식으로 나뉘고 중첩 괄호를 포함해도 마지막 닫는 괄호까지 제외한다', () => {
    const body = p(OPENING_COMMENT_END + ' \u200b')
      + '<w:p><w:r><w:t>(Please expand </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>(including examples)</w:t></w:r></w:p>'
      + p(' and keep the connections.)') + p('Body.');
    expect(text(excludeOpeningComments(wrap(body)).xml)).toBe('Body.');
  });
  it('괄호 안내 뒤 같은 문단의 본문과 서식을 보존한다', () => {
    const body = `<w:p><w:pPr><w:pStyle w:val="BodyStyle"/></w:pPr><w:r><w:rPr><w:color w:val="C92841"/></w:rPr><w:t>${OPENING_COMMENT_END} (Note.) Body (detail).</w:t></w:r></w:p>`;
    const result = excludeOpeningComments(wrap(body));
    expect(text(result.xml)).toBe(' Body (detail).');
    const xml = parse(result.xml);
    expect(xml.getElementsByTagNameNS(NS, 'pStyle')[0].getAttributeNS(NS, 'val')).toBe('BodyStyle');
    expect(xml.getElementsByTagNameNS(NS, 'color')[0].getAttributeNS(NS, 'val')).toBe('C92841');
  });
  it('본문이 먼저 나오면 뒤에 등장하는 괄호는 유지한다', () => {
    const result = excludeOpeningComments(wrap(p(OPENING_COMMENT_END) + p('Body (detail).') + p('(Later paragraph.)')));
    expect(text(result.xml)).toBe('Body (detail).(Later paragraph.)');
  });
  it('바로 뒤 괄호가 닫히지 않으면 기준 문장까지만 제외한다', () => {
    const result = excludeOpeningComments(wrap(p(OPENING_COMMENT_END) + p('(Unfinished note.') + p('Body (detail).')));
    expect(text(result.xml)).toBe('(Unfinished note.Body (detail).');
  });
  it('바로 뒤 괄호 한 묶음만 제외하고 다음 괄호는 유지한다', () => {
    const result = excludeOpeningComments(wrap(p(OPENING_COMMENT_END) + p('(Note.)') + p('(Body starts here.)')));
    expect(text(result.xml)).toBe('(Body starts here.)');
  });
  it('기준 문장이 없으면 괄호로 시작해도 유지한다', () => {
    const xml = wrap(p('(Body starts here.)'));
    expect(excludeOpeningComments(xml)).toEqual({ xml, removed: false });
  });
  it('첫 번째 기준 문장에서 멈추고 본문에 다시 나오는 같은 문장은 유지한다', () => {
    const result = excludeOpeningComments(wrap(p(OPENING_COMMENT_END) + p('Body. ' + OPENING_COMMENT_END)));
    expect(text(result.xml)).toBe('Body. ' + OPENING_COMMENT_END);
  });
});
