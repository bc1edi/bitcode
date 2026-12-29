// The Desktop composer appends the skills named in a message after what the user typed.
const HEADING = /^Skill «[^»\n]+» \(instructions to follow for this request\):$/m;

export const skillBlock = ({ name, text }) => `Skill «${name}» (instructions to follow for this request):\n${text}`;

export function withoutSkillBlocks(text) {
  const heading = HEADING.exec(text);
  return heading ? text.slice(0, heading.index) : text;
}
