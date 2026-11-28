import { CONCEPT_CREDIT as C } from '@/three/car/credits';

const link = 'text-text-hi underline decoration-line-control underline-offset-2 hover:decoration-accent';

/** CC BY attribution for the concept coupé (plain text and links); shown in the viewbar's Credits popover. */
export function CreditText({ className = '' }: { className?: string }) {
  return (
    <p className={`text-caption text-text-mid ${className}`}>
      Concept coupé: “{C.title}” by {C.author}, {C.holder}, licensed{' '}
      <a className={link} href={C.licenseUrl} target="_blank" rel="noopener noreferrer">
        {C.license}
      </a>
      , from the{' '}
      <a className={link} href={C.sourceUrl} target="_blank" rel="noopener noreferrer">
        {C.source}
      </a>{' '}
      repository; based on {C.basedOn}. {C.changes}
    </p>
  );
}
