import os

import joblib
import numpy as np


# Load trained model
model = joblib.load(os.path.join("model", "gas_leakage_random_forest.pkl"))


print("===================================")
print("   GAS LEAKAGE DETECTION SYSTEM")
print("===================================")

print("\nEnter sensor readings:")

MQ2 = float(input("MQ2: "))
MQ3 = float(input("MQ3: "))
MQ5 = float(input("MQ5: "))
MQ6 = float(input("MQ6: "))
MQ7 = float(input("MQ7: "))
MQ8 = float(input("MQ8: "))
MQ135 = float(input("MQ135: "))


# Arrange readings in the same order as training
sensor_data = np.array([
    [MQ2, MQ3, MQ5, MQ6, MQ7, MQ8, MQ135]
])


# Prediction
prediction = model.predict(sensor_data)[0]


print("\n===================================")

if prediction == 1:
    print("Prediction: LEAKAGE")
    print("Status: ALERT")
else:
    print("Prediction: NO LEAKAGE")
    print("Status: SAFE")

print("===================================")