// A-weighting applied to discrete RMS pressures before energy summation.
export function hearing(tones) {
  let power=0, strongest=0, frequency=null;
  for(const {hz,rms} of tones){
    const f2=hz*hz;
    const gain=10**0.1 * 12194**2 * f2**2 /
      ((f2+20.6**2)*Math.sqrt((f2+107.7**2)*(f2+737.9**2))*(f2+12194**2));
    const pressure=rms*gain;
    power+=pressure*pressure;
    if(pressure>strongest){strongest=pressure;frequency=hz;}
  }
  return {dba:power>0?10*Math.log10(power/(20e-6)**2):null,frequency};
}
