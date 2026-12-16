export const templates = {
  instruments: 'id,name,model,serial,location,kind,calibration_due,calibration_interval_days\nOV-42,Stability oven,ST-20,01283,Room 2,incubator,2027-05-01,365',
  parameters: 'instrument,parameter_key,label,unit,points,acceptance_limit\nOV-42,temp,Temperature,°C,25;40;60,0.5',
  runs: 'instrument,start,end,owner,project,method,samples,set_point_temp,tolerance_temp,status\nOV-42,2026-05-08 08:00,2026-05-08 10:00,Lee,STAB,M-12,B170;B171,40,1,completed\nOV-42,2026-05-10 14:00,2026-05-10 16:00,Sam,STAB,M-44,B172,40,2,completed',
  evidence: 'instrument,kind,check_code,measured_at,parameter,point,as_found,as_left,used_references\nOV-42,check,WEEKLY,2026-05-07 08:00,temp,40,0.2,,',
};

export const labels = { instruments:'Instruments', parameters:'Parameters', runs:'Run log', evidence:'Passing results' };
export type FileKind = keyof typeof templates;
export type Kind = Exclude<FileKind,'parameters'>;
export const help = {
  instruments: 'Use one row per instrument. For kind, enter hplc, balance, pipette, incubator, plate_reader, qpcr, ph_meter, centrifuge or other.',
  parameters: 'Match each instrument ID above. Give each parameter a lowercase key, its error unit and acceptance limit. Separate calibrated points with semicolons.',
  runs: 'Use past runs only. Add set_point_temp and tolerance_temp columns for a parameter named temp. Leave unknown set points blank. Use completed, cancelled or no_show for status.',
  evidence: 'Enter signed errors for passing checks and calibrations, one row per point. Separate reference IDs in used_references with semicolons. Record failures on the instrument page.',
};

