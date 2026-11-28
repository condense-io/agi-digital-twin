import { Fragment } from 'react';

/** A COVESA VSS signal path that wraps only at its dots, never mid-segment (render inside a `.num` slot). */
export function Signal({ path }: { path: string }) {
  return (
    <>
      {path.split('.').map((seg, i) => (
        <Fragment key={i}>
          {i > 0 ? (
            <>
              .<wbr />
            </>
          ) : null}
          {seg}
        </Fragment>
      ))}
    </>
  );
}
