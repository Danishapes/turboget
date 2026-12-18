import React, { useState } from 'react';
import { Dialog } from '../Dialog';
import { ExtensionStep } from './ExtensionStep';
import { FirstDownloadStep, TipsStep, VideoStep, WelcomeStep } from './GuideSteps';

const STEPS: Array<{ title: string; body: React.FC }> = [
  { title: 'Bienvenida', body: WelcomeStep },
  { title: 'Extensión del navegador', body: ExtensionStep },
  { title: 'Tu primera descarga', body: FirstDownloadStep },
  { title: 'Vídeos y música', body: VideoStep },
  { title: 'Trucos útiles', body: TipsStep },
];

/** Beginner's tutorial: opens by itself the first time, and from Ayuda → Tutorial de introducción. */
export const TutorialDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;
  const Body = STEPS[step].body;

  return (
    <Dialog
      title={`Tutorial de TurboGet — ${STEPS[step].title}`}
      width={640}
      onClose={onClose}
      onEnter={() => (last ? onClose() : setStep(step + 1))}
      footer={
        <>
          {!last && <button className="btn tut-skip" onClick={onClose}>Saltar tutorial</button>}
          <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}>Atrás</button>
          <button className="btn btn-primary" onClick={() => (last ? onClose() : setStep(step + 1))}>
            {last ? 'Empezar a usar TurboGet' : 'Siguiente'}
          </button>
        </>
      }
    >
      <div className="tut-progress" aria-label={`Paso ${step + 1} de ${STEPS.length}`}>
        {STEPS.map((s, i) => (
          <button
            key={s.title}
            className={'tut-dot' + (i === step ? ' current' : i < step ? ' done' : '')}
            onClick={() => setStep(i)}
            title={s.title}
          >
            <span>{i + 1}</span> {s.title}
          </button>
        ))}
      </div>
      <div className="tut-body">
        <Body />
      </div>
    </Dialog>
  );
};
