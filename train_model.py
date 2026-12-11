import os

import pandas as pd
import joblib

from sklearn.model_selection import train_test_split
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix


# --------------------------------
# 1. LOAD DATASET
# --------------------------------

data = pd.read_csv(os.path.join("dataset", "Gas_Leakage_RF_Synthetic.csv"))

print("Dataset loaded successfully!")
print("Dataset shape:", data.shape)
print("\nColumns:")
print(data.columns.tolist())


# --------------------------------
# 2. SELECT SENSOR FEATURES
# --------------------------------

features = [
    "MQ2_Gas",
    "MQ3_Gas",
    "MQ5_Gas",
    "MQ6_LPG",
    "MQ7_CO",
    "MQ8_H2",
    "MQ135_AirQuality"
]

X = data[features]

y = data["Leakage_Status"]


# --------------------------------
# 3. SPLIT DATA
# --------------------------------

X_train, X_test, y_train, y_test = train_test_split(
    X,
    y,
    test_size=0.20,
    random_state=42,
    stratify=y
)

print("\nTraining samples:", len(X_train))
print("Testing samples:", len(X_test))


# --------------------------------
# 4. CREATE RANDOM FOREST
# --------------------------------

model = RandomForestClassifier(
    n_estimators=100,
    random_state=42
)


# --------------------------------
# 5. TRAIN MODEL
# --------------------------------

model.fit(X_train, y_train)

print("\nRandom Forest training completed!")


# --------------------------------
# 6. PREDICTION ON TEST DATA
# --------------------------------

y_pred = model.predict(X_test)


# --------------------------------
# 7. ACCURACY
# --------------------------------

accuracy = accuracy_score(y_test, y_pred)

print("\nAccuracy:", accuracy)
print("Accuracy percentage:", accuracy * 100, "%")


# --------------------------------
# 8. CLASSIFICATION REPORT
# --------------------------------

print("\nClassification Report:")

print(
    classification_report(
        y_test,
        y_pred,
        target_names=["No Leakage", "Leakage"]
    )
)


# --------------------------------
# 9. CONFUSION MATRIX
# --------------------------------

print("\nConfusion Matrix:")

print(confusion_matrix(y_test, y_pred))


# --------------------------------
# 10. FEATURE IMPORTANCE
# --------------------------------

importance = pd.DataFrame({
    "Sensor": features,
    "Importance": model.feature_importances_
})

importance = importance.sort_values(
    by="Importance",
    ascending=False
)

print("\nSensor Importance:")
print(importance)


# --------------------------------
# 11. SAVE MODEL
# --------------------------------

os.makedirs("model", exist_ok=True)

joblib.dump(
    model,
    os.path.join("model", "gas_leakage_random_forest.pkl")
)

print("\nModel saved successfully!")
print("File: model/gas_leakage_random_forest.pkl")