import { createContext, useContext } from 'react';
import { Text } from 'react-native';
import { satParts } from '../core/satMentions.ts';
import type { SatId } from '../core/types';
import { color } from './tokens.ts';

/** True in a shared chat, where a @tag hands over the turn. */
export const HasSatTags = createContext(false);

const SatTag = ({ sat, text }: { sat: SatId; text: string }) => <Text style={{ backgroundColor: color.sats[sat], color: color.onAccent }}>{text}</Text>;

export function SatTagText({ text }: { text: string }) {
  const hasTags = useContext(HasSatTags);
  if (!hasTags) return text;
  return satParts(text).map((part, index) => (part.sat ? <SatTag key={index} sat={part.sat} text={part.text} /> : part.text));
}
